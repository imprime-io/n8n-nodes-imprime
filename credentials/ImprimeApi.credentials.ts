import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class ImprimeApi implements ICredentialType {
	name = 'imprimeApi';

	displayName = 'Imprime API';

	icon: Icon = {
		light: 'file:../nodes/Imprime/imprime.svg',
		dark: 'file:../nodes/Imprime/imprime.dark.svg',
	};

	documentationUrl = 'https://imprime.io/docs/automation/api-keys/';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'Create one in Imprime: click your avatar, then API Keys',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			required: true,
			default: 'https://app.imprime.io',
			description:
				'The address of the Imprime app, without /api. Change it only for a self-hosted instance.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'x-api-key': '={{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "").replace(/\\/api$/, "")}}/api',
			url: '/templates',
			method: 'GET',
		},
	};
}
