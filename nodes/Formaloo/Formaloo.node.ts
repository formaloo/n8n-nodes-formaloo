import {
	INodeType,
	INodeTypeDescription,
	IExecuteFunctions,
	INodeExecutionData,
	NodeOperationError,
	NodeApiError,
	NodeConnectionTypes,
	INodeParameterResourceLocator,
	type JsonObject,
} from 'n8n-workflow';

import { searchFormsForResourceLocator, getForms, getFormFields, getFormFieldsForResourceLocator, getFieldOptionsExecute, searchCityCountryChoices, readFormalooApiKey } from './FormalooFunctions';

// Read a single comma-separated selection. A quoted title may contain commas
// and uses doubled quotes for a literal quote. Never guess a partial match.
function splitSelection(value: string): string[] {
	const titles: string[] = [];
	let rest = value.trim();
	while (rest) {
		if (rest.startsWith('"')) {
			const quoted = /^"((?:[^"]|"")*)"\s*(?:,|$)/.exec(rest);
			if (!quoted || !quoted[1].trim()) return [];
			titles.push(quoted[1].replace(/""/g, '"'));
			rest = rest.slice(quoted[0].length).trimStart();
		} else {
			const comma = rest.indexOf(',');
			if (comma === -1) {
				titles.push(rest);
				break;
			}
			titles.push(rest.slice(0, comma).trim());
			rest = rest.slice(comma + 1).trimStart();
		}
	}
	return titles.filter(Boolean);
}

export class Formaloo implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Formaloo',
		name: 'formaloo',
		icon: {
			light: 'file:formaloo-picture.svg',
			dark: 'file:formaloo-picture.dark.svg',
		},
		group: ['transform'],
		defaultVersion: 1,
    version: [1],
		subtitle: '={{$parameter["operation"]}}',
		description: 'Submit data to Formaloo forms',
		usableAsTool: true,
		defaults: {
			name: 'Formaloo',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'formalooApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				required: true,
				options: [
					{
						name: 'Submit Form',
						value: 'submitForm',
						description: 'Submit data to a Formaloo form',
						action: 'Submit data to a formaloo form',
					},
				],
				default: 'submitForm',
			},
			{
				displayName: 'Form Name or ID',
				name: 'formSlug',
				type: 'resourceLocator',
				default: { mode: 'list', value: '' },
				description: 'Search and select a form. You can search by form name or slug.',
				required: true,
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select a form...',
						typeOptions: {
							searchListMethod: 'searchFormsForResourceLocator',
							searchFilterRequired: false,
							searchable: true,
						},
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'Enter Form Slug...',
					},
					{
						displayName: 'By URL',
						name: 'url',
						type: 'string',
						placeholder: 'Enter Form URL...',
					},
				],
				displayOptions: {
					show: {
						operation: ['submitForm'],
					},
				},
			},
			{
				displayName: 'Form Data',
				name: 'formData',
				type: 'fixedCollection',
				typeOptions: {
					multipleValues: true,
				},
				default: {},
				description: 'The form data to submit',
				required: true,
				displayOptions: {
					show: {
						operation: ['submitForm'],
					},
				},
				options: [
					{
						name: 'fields',
						displayName: 'Fields',
						values: [
							{
								displayName: 'Field Name or ID',
								name: 'fieldId',
								type: 'options',
								typeOptions: {
									loadOptionsMethod: 'getFormFieldsForResourceLocator',
								},
								default: '',
								description: 'The field ID from the form. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
								required: true,
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
								description: 'The value to submit for this field',
								required: true,
							},
						],
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			getForms,
			getFormFields,
			getFormFieldsForResourceLocator,
		},
		listSearch: {
			searchFormsForResourceLocator,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;

				if (operation === 'submitForm') {
					const formSlugParam = this.getNodeParameter('formSlug', i) as string | INodeParameterResourceLocator;

					// Handle resourceLocator parameter format
					let formSlug: string;
					if (typeof formSlugParam === 'object' && formSlugParam !== null && '__rl' in formSlugParam) {
						// ResourceLocator format
						formSlug = String(formSlugParam.value || '');
					} else {
						// Legacy string format (backward compatibility)
						formSlug = String(formSlugParam || '');
					}

					const formData = this.getNodeParameter('formData', i) as {
						fields: Array<{ fieldId: string; value: string }>;
					};

					const credentials = await this.getCredentials('formalooApi');

					// Validate credentials
					if (!credentials.secret_api || !readFormalooApiKey(credentials)) {
						throw new NodeOperationError(this.getNode(), 'Missing required credentials. Please check your Formaloo API credentials.');
					}

					// Validate form slug
					if (!formSlug || formSlug.trim() === '') {
						throw new NodeOperationError(this.getNode(), 'Form is required. Please select a form from the dropdown.');
					}

					// Build the request body
					const requestBody: Record<string, string | string[]> = {};

					const validFieldTypes = ['dropdown', 'choice', 'multiple_select', 'city', 'country'] as const;

					// Add form fields
					if (formData.fields && Array.isArray(formData.fields)) {
						for (const field of formData.fields) {
							// Check if field type include complex fields, get proper slug to submit
							// Get field type
							const parts = field.fieldId.split(' - ');
							const fieldId = parts[0];
							const fieldType = parts[1].trim();

							if (fieldType && (validFieldTypes as readonly string[]).includes(fieldType)) {
								if (fieldType == 'dropdown' || fieldType == 'choice') {

									const fieldOptions = await getFieldOptionsExecute.call(this, fieldId);

									const fieldDetails = fieldOptions.find((option) => option.title.toLowerCase() === field.value.toLowerCase());
									if (fieldDetails && fieldDetails.slug) {
										requestBody[fieldId] = fieldDetails.slug;
									} else {
										throw new NodeOperationError(this.getNode(), `Field option not found for value: ${field.value}`);
									}
								} else if (fieldType == 'multiple_select') {

									const fieldOptions = await getFieldOptionsExecute.call(this, fieldId);
									const titles = splitSelection(field.value);
									if (!titles.length) {
										throw new NodeOperationError(this.getNode(), 'Expected a comma-separated list of option titles.');
									}
									const slugs = new Set<string>();
									for (const title of titles) {
										const match = fieldOptions.find((option) => option.title.toLowerCase() === title.toLowerCase());
										if (!match?.slug) {
											throw new NodeOperationError(this.getNode(), `Field option not found for value: ${title}`);
										}
										slugs.add(match.slug);
									}
									requestBody[fieldId] = [...slugs];
								} else if (fieldType == 'city' || fieldType == 'country') {
									const cityCountryResult = await searchCityCountryChoices.call(this, fieldId, field.value);
									if (cityCountryResult) {
										requestBody[fieldId] = cityCountryResult.slug;
									} else {
										throw new NodeOperationError(this.getNode(), `City/Country not found for value: ${field.value}`);
									}
								}
							} else if (field.fieldId && field.value !== undefined) {
								requestBody[fieldId] = field.value;
							}
						}
					}

					// If requestBody is empty, throw an error
					if (Object.keys(requestBody).length === 0) {
						throw new NodeOperationError(this.getNode(), 'No valid fields to submit. Please check the form data.');
					}

					// Make the API request
					const apiUrl = `https://api.formaloo.me/v3.0/form-displays/slug/${formSlug}/submit/`;

					const response = await this.helpers.httpRequestWithAuthentication.call(this, 'formalooApi', {
						method: 'POST',
						url: apiUrl,
						body: requestBody,
						json: true,
					});

					returnData.push({
						json: {
							success: true,
							response: response,
							submittedData: requestBody,
							formSlug: formSlug,
							timestamp: new Date().toISOString(),
						},
						pairedItem: { item: i },
					});
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: {
							success: false,
							error: error.message,
							timestamp: new Date().toISOString(),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
