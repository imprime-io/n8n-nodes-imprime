import type {
	IExecuteFunctions,
	IN8nHttpFullResponse,
	INodeExecutionData,
	INodeParameterResourceLocator,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import type { ImprimeVariable, ImprimeWarning } from './GenericFunctions';
import {
	getHeader,
	getTemplate,
	imprimeJsonRequest,
	imprimeRequest,
	resolveTemplateId,
} from './GenericFunctions';
import { getVariables, searchTemplates } from './methods';
import { buildPayload } from './payload';

interface ImprimePreview {
	url: string;
	expiresAt: string;
	pageCount: number;
	warnings?: ImprimeWarning[];
}

interface GeneratePdfOptions {
	binaryPropertyName?: string;
	treatWarningsAsErrors?: boolean;
}

/** The file name from `attachment; filename="Invoice.pdf"; filename*=UTF-8''Invoice.pdf`. */
function parseFileName(contentDisposition: string | undefined): string | undefined {
	if (!contentDisposition) return undefined;
	const encoded = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(contentDisposition)?.[1];
	if (encoded) {
		try {
			return decodeURIComponent(encoded.trim());
		} catch {
			// Not valid percent-encoding: fall back to the plain filename parameter.
		}
	}
	return /filename\s*=\s*"?([^";]+)"?/.exec(contentDisposition)?.[1]?.trim() || undefined;
}

function parseWarnings(header: string | undefined): ImprimeWarning[] {
	if (!header) return [];
	try {
		const warnings: unknown = JSON.parse(header);
		return Array.isArray(warnings) ? (warnings as ImprimeWarning[]) : [];
	} catch {
		return [{ code: 'UNREADABLE_WARNINGS', page: 0, shapes: 0, message: header }];
	}
}

function parseGenerationTime(response: IN8nHttpFullResponse): number | null {
	const time = Number(getHeader(response, 'x-generation-time'));
	return Number.isFinite(time) ? time : null;
}

export class Imprime implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Imprime',
		name: 'imprime',
		icon: { light: 'file:imprime.svg', dark: 'file:imprime.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle:
			'={{ { generatePdf: "Generate PDF", createPreview: "Create preview" }[$parameter["operation"]] }}',
		description: 'Generate PDFs from Imprime templates',
		defaults: {
			name: 'Imprime',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'imprimeApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Generate PDF',
						value: 'generatePdf',
						description: "Render a template with the item's values and return the PDF file",
						action: 'Generate PDF from template',
					},
					{
						name: 'Create Preview',
						value: 'createPreview',
						description:
							"Render a template with the item's values and return a link to review it in Imprime",
						action: 'Create preview of template',
					},
				],
				default: 'generatePdf',
			},
			{
				displayName: 'Template',
				name: 'template',
				type: 'resourceLocator',
				default: { mode: 'list', value: '' },
				required: true,
				description: 'The template to render',
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select a template...',
						typeOptions: {
							searchListMethod: 'searchTemplates',
							searchable: true,
						},
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. 6ada52d12b452e53f3c518e3',
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^[0-9a-fA-F]{24}$',
									errorMessage: 'A template ID has 24 hexadecimal characters',
								},
							},
						],
					},
					{
						displayName: 'By Code',
						name: 'code',
						type: 'string',
						placeholder: 'e.g. INVOICE_FR',
					},
				],
			},
			{
				displayName: 'Variables',
				name: 'variables',
				type: 'resourceMapper',
				noDataExpression: true,
				default: {
					mappingMode: 'defineBelow',
					value: null,
				},
				required: true,
				description:
					'Values for the variables of the template. Leave a variable empty to use its default. For an image, give the name of a binary field holding a PNG or JPEG, or a data URL.',
				typeOptions: {
					loadOptionsDependsOn: ['template.value'],
					resourceMapper: {
						resourceMapperMethod: 'getVariables',
						mode: 'add',
						fieldWords: {
							singular: 'variable',
							plural: 'variables',
						},
						addAllFields: true,
						multiKeyMatch: false,
						supportAutoMap: true,
						showTypeConversionOptions: true,
					},
				},
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: {
					show: {
						operation: ['generatePdf'],
					},
				},
				options: [
					{
						displayName: 'Put Output File in Field',
						name: 'binaryPropertyName',
						type: 'string',
						default: 'data',
						hint: 'The name of the output binary field to put the PDF in',
					},
					{
						displayName: 'Treat Warnings as Errors',
						name: 'treatWarningsAsErrors',
						type: 'boolean',
						default: false,
						description:
							'Whether to fail instead of returning the PDF when some content starts beyond the edge of its page and is left out',
					},
				],
			},
		],
	};

	methods = {
		listSearch: {
			searchTemplates,
		},
		resourceMapping: {
			getVariables,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		// Lookups shared by the items of this execution.
		const templateIds = new Map<string, string>();
		const templateVariables = new Map<string, ImprimeVariable[]>();

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const template = this.getNodeParameter('template', i) as INodeParameterResourceLocator;
				const templateId = await resolveTemplateId.call(this, template, templateIds, i);

				let variables = templateVariables.get(templateId);
				if (!variables) {
					variables = (await getTemplate.call(this, templateId, i)).variableData ?? [];
					templateVariables.set(templateId, variables);
				}
				const body = await buildPayload.call(this, i, variables);
				const id = encodeURIComponent(templateId);

				if (operation === 'createPreview') {
					const preview = (await imprimeJsonRequest.call(
						this,
						'POST',
						`/templates/${id}/previews`,
						{
							body,
							itemIndex: i,
						},
					)) as ImprimePreview;
					returnData.push({
						json: {
							url: preview.url,
							expiresAt: preview.expiresAt,
							pageCount: preview.pageCount,
							warnings: preview.warnings ?? [],
						},
						pairedItem: { item: i },
					});
					continue;
				}

				if (operation !== 'generatePdf') {
					throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`, {
						itemIndex: i,
					});
				}

				const options = this.getNodeParameter('options', i, {}) as GeneratePdfOptions;
				const response = await imprimeRequest.call(this, 'POST', `/export/${id}/pdf`, {
					body,
					accept: 'application/pdf, application/json',
					itemIndex: i,
				});

				const warnings = parseWarnings(getHeader(response, 'x-export-warnings'));
				if (options.treatWarningsAsErrors && warnings.length) {
					throw new NodeOperationError(
						this.getNode(),
						`Some content doesn't fit on its page: ${warnings.map((w) => w.message).join(' ')}`,
						{
							description:
								"Shorten the lists or texts that overflow, or turn off 'Treat Warnings as Errors' to get the PDF anyway",
							itemIndex: i,
						},
					);
				}

				const fileName =
					parseFileName(getHeader(response, 'content-disposition')) ?? 'document.pdf';
				const binaryPropertyName = options.binaryPropertyName?.trim() || 'data';
				const pdf = Buffer.from(response.body as ArrayBuffer);

				returnData.push({
					json: {
						fileName,
						templateId,
						generationTime: parseGenerationTime(response),
						warnings,
					},
					binary: {
						[binaryPropertyName]: await this.helpers.prepareBinaryData(
							pdf,
							fileName,
							'application/pdf',
						),
					},
					pairedItem: { item: i },
				});
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							error: (error as Error).message,
							...(error.description ? { description: error.description as string } : {}),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeApiError) {
					error.context.itemIndex ??= i;
					// Hands back the same error: it already carries the API's message and code.
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
