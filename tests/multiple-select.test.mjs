import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Formaloo } from '../dist/nodes/Formaloo/Formaloo.node.js';

const options = [
	{ title: 'Design', slug: 'design' },
	{ title: 'Development', slug: 'dev' },
	{ title: 'Sales, EMEA', slug: 'sales-emea' },
	{ title: 'Team "A", EU', slug: 'team-a' },
	{ title: 'طراحی', slug: 'fa' },
];

function workflow(values, continueOnFail = true, type = 'multiple_select') {
	const posts = [];
	const context = {
		getInputData: () => values.map(() => ({ json: {} })),
		getNode: () => ({ name: 'Formaloo', type: 'formaloo', typeVersion: 1, parameters: {} }),
		getCredentials: async () => ({ secret_api: 'mock', apiKey: 'mock' }),
		getNodeParameter(key, index) {
			return {
				operation: 'submitForm',
				formSlug: 'sample',
				formData: { fields: [{ fieldId: 'services - ' + type, value: values[index] }] },
			}[key];
		},
		continueOnFail: () => continueOnFail,
		helpers: {
			async httpRequestWithAuthentication(_, req) {
				if (req.method === 'GET') return { data: { field: { choice_items: options } } };
				assert.equal(req.method, 'POST');
				posts.push(req.body);
				return { ok: true };
			},
		},
	};
	return { posts, run: async () => (await new Formaloo().execute.call(context))[0] };
}

for (const [value, expected] of [
	['Design, Development', ['design', 'dev']],
	[' development , DESIGN ', ['dev', 'design']],
	['Design, design, Design', ['design']],
	['Design, "Sales, EMEA"', ['design', 'sales-emea']],
	['"Team ""A"", EU", طراحی', ['team-a', 'fa']],
]) {
	test('maps ' + value, async () => {
		const { run, posts } = workflow([value]);
		const [item] = await run();
		assert.equal(item.json.success, true);
		assert.deepEqual(posts, [{ services: expected }]);
	});
}

for (const value of ['Design, Developmnt', 'Unknown', 'Design, Sales, EMEA', 'Design, "Sales, EMEA', 'Design, "Design"x', ', ,']) {
	test('does not POST invalid selection: ' + value, async () => {
		const { run, posts } = workflow([value]);
		const [item] = await run();
		assert.equal(posts.length, 0);
		assert.equal(item.json.success, false);
		assert.ok(item.json.error);
	});
}

test('reports the unmatched title and continues with the next item', async () => {
	const { run, posts } = workflow(['Design, Developmnt', 'Development']);
	const [first, second] = await run();
	assert.match(first.json.error, /Developmnt/);
	assert.equal(second.pairedItem.item, 1);
	assert.deepEqual(posts, [{ services: ['dev'] }]);
});

test('stops on the invalid item when Continue On Fail is off', async () => {
	const { run, posts } = workflow(['Design, Developmnt', 'Development'], false);
	await assert.rejects(run, /Developmnt/);
	assert.deepEqual(posts, []);
});

test('leaves commas in a plain text field alone', async () => {
	const { run, posts } = workflow(['Design, Development'], false, 'text');
	await run();
	assert.deepEqual(posts, [{ services: 'Design, Development' }]);
});
