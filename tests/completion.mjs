import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readCompletion} from '../dist/completion.js';
import {start} from './rpc.mjs';

const reply = (message, finish_reason = 'stop') => ({choices: [{message, finish_reason}]});

test('completions are read as plain text or typed blocks', () => {
    assert.deepEqual(readCompletion(reply({content: ' SELECT 1; '})), {
        text: 'SELECT 1;',
        truncated: false,
    });
    const blocks = [
        {type: 'reasoning', summary: [{type: 'summary_text', text: 'thinking'}]},
        {type: 'text', text: 'SELECT ', thoughtSignature: 'opaque'},
        {type: 'text', text: '1;'},
        {type: 'image_url', image_url: {url: 'data:'}},
        null,
    ];
    assert.equal(readCompletion(reply({content: blocks})).text, 'SELECT 1;');
    const fenced = ['```sql\nSELECT 1;\n```', '```sql\nSELECT 2;\n```'];
    assert.equal(
        readCompletion(reply({content: fenced.map((text) => ({type: 'text', text}))})).text,
        fenced.join('\n'),
    );
    const literal = ["SELECT '```", "```';"];
    assert.equal(
        readCompletion(reply({content: literal.map((text) => ({type: 'text', text}))})).text,
        literal.join(''),
    );
    assert.equal(readCompletion(reply({content: 'SELECT'}, 'length')).truncated, true);
});

test('replies without text explain what happened', () => {
    const cases = [
        [reply({content: null, refusal: 'Not allowed'}), /declined to answer: Not allowed/],
        [reply({content: ''}, 'content_filter'), /content filter/],
        [reply({content: ''}, 'length'), /output limit before answering/],
        [reply({content: [{type: 'reasoning', summary: []}]}), /returned no text/],
        [{}, /returned no text/],
        [null, /returned no text/],
    ];
    for (const [response, message] of cases)
        assert.throws(() => readCompletion(response), message);
});

test('the assistant scope reads replies without a connection or credentials', async () => {
    const plugin = start();
    const call = (response, extra = {}) =>
        plugin.call('extension', {
            method: 'neon_ai_response',
            args: {model: 'test-model', response},
            secrets: {},
            context: {plugin_id: 'neon', scope: 'ai-response'},
            ...extra,
        });
    const complete = reply({content: [{type: 'text', text: 'SELECT 1;'}]});
    try {
        assert.equal(await call(complete), 'SELECT 1;');
        await assert.rejects(call(reply({content: 'SELECT'}, 'length')), /test-model.*incomplete/);
        await assert.rejects(call(complete, {params: {}}), /cannot include a connection/);
        await assert.rejects(call(complete, {method: 'neon_status'}), /Unsupported/);
        await assert.rejects(
            call(complete, {context: {plugin_id: 'other', scope: 'ai-response'}}),
            /connection context/,
        );
    } finally {
        plugin.close();
    }
});
