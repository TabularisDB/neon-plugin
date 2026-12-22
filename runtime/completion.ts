import {text, type Params} from './database.js';

export interface Completion {
    text: string;
    /** The model stopped at its output limit, so the text is incomplete. */
    truncated: boolean;
}

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

/** Some models answer with typed blocks, where reasoning sits next to the text. */
function contentText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    let joined = '';
    let afterCodeBlock = false;
    for (const block of content.map(record)) {
        if (block.type !== 'text' || typeof block.text !== 'string') continue;
        const trimmed = block.text.trim();
        const opensFence = trimmed.startsWith('```');
        // Two complete code blocks need a line break, or their fences merge.
        joined += afterCodeBlock && opensFence ? `\n${block.text}` : block.text;
        afterCodeBlock = opensFence && trimmed.endsWith('\n```');
    }
    return joined;
}

/** Read a chat completion from any model served by the gateway. */
export function readCompletion(response: unknown): Completion {
    const choices = record(response).choices;
    const choice = record(Array.isArray(choices) ? choices[0] : undefined);
    const message = record(choice.message);
    const truncated = choice.finish_reason === 'length';
    const answer = contentText(message.content).trim();
    if (answer) return {text: answer, truncated};
    if (typeof message.refusal === 'string' && message.refusal.trim())
        throw new Error(`The model declined to answer: ${message.refusal.trim()}`);
    if (choice.finish_reason === 'content_filter')
        throw new Error('The answer was blocked by the content filter of the model.');
    if (truncated)
        throw new Error(
            'The model reached its output limit before answering. Try a shorter request or another model.',
        );
    throw new Error('The model returned no text. Choose another model.');
}

/** Tabularis runs or saves what it gets here, so half an answer is an error. */
export function assistantText(method: string, args: Params): string {
    if (method !== 'neon_ai_response') throw new Error('Unsupported AI response method');
    const completion = readCompletion(args.response);
    if (completion.truncated)
        throw new Error(
            `${text(args.model, 'model')} reached its output limit, so the answer is incomplete. Try a shorter request or another model.`,
        );
    return completion.text;
}
