import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IN8nHttpFullResponse,
	INodeParameterResourceLocator,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

type ImprimeContext = IExecuteFunctions | ILoadOptionsFunctions;

export type ImprimeVariableType = 'string' | 'boolean' | 'image' | 'object-list';

export interface ImprimeVariable {
	_id?: string;
	name: string;
	type: ImprimeVariableType;
	required?: boolean;
	default?: unknown;
	maxLength?: number;
	maxItems?: number;
	itemFields?: ImprimeVariable[];
}

export interface ImprimeTemplateSummary {
	_id: string;
	title: string;
	code?: string;
}

export interface ImprimeTemplate extends ImprimeTemplateSummary {
	variableData?: ImprimeVariable[];
}

export interface ImprimeWarning {
	code: string;
	page: number;
	shapes: number;
	message: string;
}

interface ImprimeErrorBody {
	code?: string;
	error?: string;
}

/** An export answers 429 while the account already renders 2 PDFs: wait 1 s, 2 s, 3 s… and retry. */
const MAX_ATTEMPTS = 5;
const RETRY_STEP_MS = 1000;

const ERROR_HINTS: Record<string, string> = {
	REQUIRED_VARIABLE_MISSING:
		"Map a value to every required variable in 'Variables', and to every required field of each list item",
	VARIABLE_TOO_LONG: 'Shorten the value, or raise its max length in the Imprime editor',
	VARIABLE_TOO_MANY_ITEMS:
		'Send fewer items, or raise the max items of the list in the Imprime editor',
	INVALID_IMAGE_VALUE:
		'Give the name of a binary field holding a PNG or JPEG, or a data URL (data:image/png;base64,…)',
	NO_PAGE_TO_EXPORT:
		'Every page is hidden by its condition or repeated over an empty list: check the boolean and list values',
	UNAUTHENTICATED: 'Check the API key in the Imprime credential, or create a new one in Imprime',
	API_KEY_NOT_ALLOWED: 'This route is not open to API keys',
	TEMPLATE_NOT_FOUND:
		'Check the template ID or code, and that the template belongs to the account of the API key',
	EXPORT_BUSY:
		'Imprime is busy with other exports of this account: run fewer at once, or retry later',
};

const STATUS_HINTS: Record<number, string> = {
	408: 'Rendering took more than 30 seconds: send fewer list items, or smaller images',
	413: 'The request is over 10 MB: send smaller images',
};

/** The app's address from the credential, without a trailing slash or /api. */
export async function getAppUrl(this: ImprimeContext): Promise<string> {
	const { baseUrl } = await this.getCredentials<{ baseUrl?: string }>('imprimeApi');
	return (baseUrl || 'https://app.imprime.io')
		.trim()
		.replace(/\/+$/, '')
		.replace(/\/api$/, '');
}

function parseJson(body: unknown): unknown {
	if (body === undefined || body === null) return undefined;
	const text = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function toApiError(
	this: ImprimeContext,
	response: IN8nHttpFullResponse,
	itemIndex?: number,
): NodeApiError {
	const parsed = parseJson(response.body);
	const body: ImprimeErrorBody =
		parsed && typeof parsed === 'object' ? (parsed as ImprimeErrorBody) : {};
	const status = response.statusCode;
	const hint = (body.code && ERROR_HINTS[body.code]) || STATUS_HINTS[status];
	const description = [body.code, hint].filter(Boolean).join(': ');

	return new NodeApiError(
		this.getNode(),
		(body.code || body.error ? body : { statusCode: status, body: parsed ?? null }) as JsonObject,
		{
			message: body.error || `Imprime answered ${status} ${response.statusMessage ?? ''}`.trim(),
			description: description || undefined,
			httpCode: String(status),
			itemIndex,
		},
	);
}

/**
 * Calls the Imprime API with the credential's key, retries on 429 EXPORT_BUSY, and turns every
 * other non-2xx answer into a NodeApiError whose message is the API's `error`.
 */
export async function imprimeRequest(
	this: ImprimeContext,
	method: IHttpRequestMethods,
	path: string,
	options: { body?: IDataObject; accept?: string; itemIndex?: number } = {},
): Promise<IN8nHttpFullResponse> {
	const appUrl = await getAppUrl.call(this);
	const headers: IDataObject = { Accept: options.accept ?? 'application/json' };
	const request: IHttpRequestOptions = {
		method,
		url: `${appUrl}/api${path}`,
		headers,
		encoding: 'arraybuffer',
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	if (options.body !== undefined) {
		// Sent as a string so that an empty body still goes out as {}.
		request.body = JSON.stringify(options.body);
		headers['Content-Type'] = 'application/json';
	}

	for (let attempt = 1; ; attempt++) {
		const response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'imprimeApi',
			request,
		)) as IN8nHttpFullResponse;

		if (response.statusCode === 429 && attempt < MAX_ATTEMPTS) {
			await sleep(attempt * RETRY_STEP_MS);
			continue;
		}
		if (response.statusCode >= 200 && response.statusCode < 300) {
			return response;
		}
		throw toApiError.call(this, response, options.itemIndex);
	}
}

/** Same as imprimeRequest, for the routes that answer JSON. */
export async function imprimeJsonRequest(
	this: ImprimeContext,
	method: IHttpRequestMethods,
	path: string,
	options: { body?: IDataObject; itemIndex?: number } = {},
): Promise<unknown> {
	const response = await imprimeRequest.call(this, method, path, options);
	return parseJson(response.body);
}

export function getHeader(response: IN8nHttpFullResponse, name: string): string | undefined {
	const value = response.headers[name.toLowerCase()];
	if (Array.isArray(value)) return value.length ? String(value[0]) : undefined;
	return value === undefined || value === null ? undefined : String(value);
}

/**
 * The template's ID. A code is looked up in GET /templates, since the API reads templates by ID
 * only. `cache` keeps the lookups of one execution.
 */
export async function resolveTemplateId(
	this: ImprimeContext,
	template: INodeParameterResourceLocator,
	cache: Map<string, string> = new Map(),
	itemIndex?: number,
): Promise<string> {
	const value = String(template.value ?? '').trim();
	if (!value) {
		throw new NodeOperationError(this.getNode(), 'No template selected', {
			description: "Choose a template in 'Template', from the list, by ID or by code",
			itemIndex,
		});
	}
	if (template.mode !== 'code') return value;

	const cached = cache.get(value);
	if (cached) return cached;

	const templates = await listTemplates.call(this, itemIndex);
	const match = templates.find((t) => t.code === value);
	if (!match) {
		throw new NodeOperationError(this.getNode(), `No template has the code "${value}"`, {
			description:
				'Check the code next to the template title in the Imprime editor, including its case',
			itemIndex,
		});
	}
	cache.set(value, match._id);
	return match._id;
}

export async function getTemplate(
	this: ImprimeContext,
	templateId: string,
	itemIndex?: number,
): Promise<ImprimeTemplate> {
	return (await imprimeJsonRequest.call(
		this,
		'GET',
		`/templates/${encodeURIComponent(templateId)}`,
		{
			itemIndex,
		},
	)) as ImprimeTemplate;
}

export async function listTemplates(
	this: ImprimeContext,
	itemIndex?: number,
): Promise<ImprimeTemplateSummary[]> {
	const templates = await imprimeJsonRequest.call(this, 'GET', '/templates', { itemIndex });
	return Array.isArray(templates) ? (templates as ImprimeTemplateSummary[]) : [];
}
