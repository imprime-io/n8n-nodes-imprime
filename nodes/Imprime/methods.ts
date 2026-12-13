import type {
	FieldType,
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeParameterResourceLocator,
	ResourceMapperField,
	ResourceMapperFields,
} from 'n8n-workflow';

import type { ImprimeVariable, ImprimeVariableType } from './GenericFunctions';
import { getAppUrl, getTemplate, listTemplates, resolveTemplateId } from './GenericFunctions';

const FIELD_TYPES: Record<ImprimeVariableType, FieldType> = {
	string: 'string',
	boolean: 'boolean',
	image: 'string',
	'object-list': 'array',
};

const MAX_DEFAULT_LENGTH = 30;
const MAX_LISTED_ITEM_FIELDS = 5;

export async function searchTemplates(
	this: ILoadOptionsFunctions,
	filter?: string,
): Promise<INodeListSearchResult> {
	const [templates, appUrl] = await Promise.all([listTemplates.call(this), getAppUrl.call(this)]);
	const query = filter?.trim().toLowerCase();

	return {
		results: templates
			.filter(
				({ title, code }) =>
					!query ||
					(title ?? '').toLowerCase().includes(query) ||
					(code ?? '').toLowerCase().includes(query),
			)
			.map(({ _id, title, code }) => ({
				name: code ? `${title} (${code})` : title,
				value: _id,
				url: `${appUrl}/editor/${_id}`,
			})),
	};
}

function isBlank(value: unknown): boolean {
	return (
		value === undefined ||
		value === null ||
		(typeof value === 'string' && value.trim() === '') ||
		(Array.isArray(value) && value.length === 0)
	);
}

function shorten(text: string): string {
	const oneLine = text.replace(/\s+/g, ' ').trim();
	return oneLine.length > MAX_DEFAULT_LENGTH
		? `${oneLine.slice(0, MAX_DEFAULT_LENGTH - 1)}…`
		: oneLine;
}

/** What the field takes, when its name alone doesn't say it. */
function describeType(variable: ImprimeVariable): string | undefined {
	if (variable.type === 'image') return 'image: binary field or data URL';
	if (variable.type !== 'object-list') return undefined;

	const names = (variable.itemFields ?? []).map((field) =>
		field.type === 'object-list' ? `${field.name}[]` : field.name,
	);
	if (!names.length) return 'list';
	const listed = names.slice(0, MAX_LISTED_ITEM_FIELDS).join(', ');
	return `list of ${listed}${names.length > MAX_LISTED_ITEM_FIELDS ? ', …' : ''}`;
}

/** The value Imprime uses when the field is left empty. */
function describeDefault(variable: ImprimeVariable): string | undefined {
	const value = variable.default;
	if (isBlank(value)) return undefined;

	switch (variable.type) {
		case 'image':
			return 'has a default';
		case 'object-list':
			return Array.isArray(value)
				? `default: ${value.length} item${value.length === 1 ? '' : 's'}`
				: undefined;
		default:
			return `default: ${shorten(typeof value === 'string' ? value : JSON.stringify(value))}`;
	}
}

function toField(variable: ImprimeVariable): ResourceMapperField {
	// A resource mapper field has no description: its label carries the type and the default.
	const notes = [describeType(variable), describeDefault(variable)].filter(Boolean);
	const field: ResourceMapperField = {
		id: variable.name,
		displayName: notes.length ? `${variable.name} (${notes.join('; ')})` : variable.name,
		required: variable.required === true,
		defaultMatch: false,
		canBeUsedToMatch: false,
		display: true,
		type: FIELD_TYPES[variable.type] ?? 'string',
	};
	// A toggle can't be left empty: show the template's own default rather than "off".
	if (variable.type === 'boolean' && typeof variable.default === 'boolean') {
		field.defaultValue = variable.default;
	}
	return field;
}

export async function getVariables(this: ILoadOptionsFunctions): Promise<ResourceMapperFields> {
	const template = this.getNodeParameter('template', null) as INodeParameterResourceLocator | null;
	if (!template?.value) {
		return { fields: [], emptyFieldsNotice: 'Choose a template to see its variables' };
	}

	const templateId = await resolveTemplateId.call(this, template);
	const { variableData } = await getTemplate.call(this, templateId);
	if (!variableData?.length) {
		return {
			fields: [],
			emptyFieldsNotice: 'This template has no variables: it is generated as it is',
		};
	}
	return { fields: variableData.map(toField) };
}
