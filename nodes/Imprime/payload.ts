import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import type { ImprimeVariable } from './GenericFunctions';

/** Imprime refuses request bodies over 10 MB, images included. */
const MAX_BODY_BYTES = 10 * 1024 * 1024;

const IMAGE_SIGNATURES: Array<{ mimeType: string; bytes: number[] }> = [
	{ mimeType: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
	{ mimeType: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
];

/** Values Imprime replaces with the variable's default: they need not be sent. */
function isEmptyValue(value: unknown): boolean {
	return (
		value === undefined ||
		value === null ||
		(typeof value === 'string' && value.trim() === '') ||
		(Array.isArray(value) && value.length === 0)
	);
}

function quote(text: string): string {
	return text.length > 60 ? `'${text.slice(0, 59)}…'` : `'${text}'`;
}

/** The type of a PNG or JPEG file from its first bytes, whatever its declared MIME type. */
function sniffImageType(buffer: Buffer): string | undefined {
	return IMAGE_SIGNATURES.find(({ bytes }) => bytes.every((byte, i) => buffer[i] === byte))
		?.mimeType;
}

async function binaryToDataUrl(
	this: IExecuteFunctions,
	itemIndex: number,
	variable: string,
	field: string,
): Promise<string> {
	const binary = this.getInputData()[itemIndex].binary?.[field];
	if (!binary) {
		const isUrl = /^https?:\/\//i.test(field);
		throw new NodeOperationError(
			this.getNode(),
			`The image variable '${variable}' names no binary field of this item: ${quote(field)}`,
			{
				description: isUrl
					? 'Imprime takes images as files, not links: download the image first, for example with an HTTP Request node, then give the name of its binary field (e.g. data)'
					: 'Give the name of a binary field of the input item that holds a PNG or JPEG (e.g. data), or a data URL (data:image/png;base64,…)',
				itemIndex,
			},
		);
	}

	const buffer = await this.helpers.getBinaryDataBuffer(itemIndex, field);
	const mimeType = sniffImageType(buffer);
	if (!mimeType) {
		const declared = [binary.fileName, binary.mimeType].filter(Boolean).join(', ');
		throw new NodeOperationError(
			this.getNode(),
			`The image for variable '${variable}' is not a PNG or JPEG${declared ? ` (${declared})` : ''}`,
			{
				description: `Imprime draws PNG and JPEG images only. Convert the file in binary field '${field}' first, for example with the Edit Image node.`,
				itemIndex,
			},
		);
	}
	return `data:${mimeType};base64,${buffer.toString('base64')}`;
}

/**
 * The request body for one item: the mapped values, or the item's JSON as it is in automatic
 * mode, without empty values so that the template's defaults apply. An image variable given
 * the name of a binary field gets that file as a data URL.
 */
export async function buildPayload(
	this: IExecuteFunctions,
	itemIndex: number,
	variables: ImprimeVariable[],
): Promise<IDataObject> {
	const autoMap =
		this.getNodeParameter('variables.mappingMode', itemIndex, 'defineBelow') === 'autoMapInputData';
	const values: IDataObject = autoMap
		? { ...this.getInputData()[itemIndex].json }
		: ((this.getNodeParameter('variables.value', itemIndex, {}) as IDataObject | null) ?? {});

	const types = new Map(variables.map(({ name, type }) => [name, type]));
	const payload: IDataObject = {};

	for (const [name, value] of Object.entries(values)) {
		if (isEmptyValue(value)) continue;
		const type = types.get(name);

		if (type === 'image' && typeof value === 'string' && !value.trim().startsWith('data:')) {
			payload[name] = await binaryToDataUrl.call(this, itemIndex, name, value.trim());
		} else if (type === 'boolean' && (value === 'true' || value === 'false')) {
			// Imprime compares strictly: the string "true" would show nothing.
			payload[name] = value === 'true';
		} else {
			payload[name] = value;
		}
	}

	const size = Buffer.byteLength(JSON.stringify(payload));
	if (size > MAX_BODY_BYTES) {
		throw new NodeOperationError(
			this.getNode(),
			`The values of this item weigh ${(size / 1024 / 1024).toFixed(1)} MB, over Imprime's 10 MB limit`,
			{
				description:
					'Images count toward the limit, base64-encoded: resize or compress them, for example with the Edit Image node',
				itemIndex,
			},
		);
	}
	return payload;
}
