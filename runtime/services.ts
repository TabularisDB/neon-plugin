import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    ListObjectsV2Command,
    ListBucketsCommand,
} from '@aws-sdk/client-s3';
import {createRealtime, rawSql} from '@neon/realtime/server';
import {env} from './env.js';
import {text, type Params} from './database.js';
import {readStorageText} from './storage.js';
import {realtimeSession} from './realtime.js';
import {readCompletion} from './completion.js';
import {storageTransfer, storageBucket} from './storageTransfers.js';

async function json(response: Response): Promise<unknown> {
    if (!response.ok) throw new Error(`Neon service returned HTTP ${response.status}`);
    return response.json();
}

/** Keeps a test prompt cheap while leaving reasoning models room to answer. */
const PROMPT_TOKEN_LIMIT = 1024;

async function gateway(path: string, body?: Params): Promise<unknown> {
    const response = await fetch(`${env('NEON_AI_GATEWAY_BASE_URL')}/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
            authorization: `Bearer ${env('NEON_AI_GATEWAY_TOKEN')}`,
            'content-type': 'application/json',
        },
        ...(body ? {body: JSON.stringify(body)} : {}),
        signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) throw new Error(gatewayError(response.status));
    return response.json();
}

/** Response bodies can echo the request, so only the status is reported. */
function gatewayError(status: number): string {
    if (status === 401 || status === 403)
        return 'AI Gateway rejected the credentials of this connection. Update them in Setup.';
    if (status === 429) return 'The model is busy or rate limited. Try again shortly.';
    return `AI Gateway returned HTTP ${status}`;
}

export async function service(
    method: string,
    args: Params,
    connectionId?: string,
): Promise<unknown> {
    if (method.startsWith('neon_storage_upload_') || method === 'neon_storage_download') {
        if (!connectionId) throw new Error('A saved connection is required for file transfers');
        return storageTransfer(method, args, connectionId);
    }
    if (['neon_realtime_start', 'neon_realtime_poll', 'neon_realtime_stop'].includes(method)) {
        if (!connectionId)
            throw new Error('A saved connection is required for Realtime subscriptions');
        return realtimeSession(method, args, connectionId);
    }
    const timeout = AbortSignal.timeout(30000);
    switch (method) {
        case 'neon_auth_session':
            return json(
                await fetch(`${env('NEON_AUTH_BASE_URL')}/get-session`, {
                    headers: typeof args.cookie === 'string' ? {cookie: args.cookie} : {},
                    signal: timeout,
                }),
            );
        case 'neon_auth_sign_up':
        case 'neon_auth_sign_in':
        case 'neon_auth_sign_out': {
            const route =
                method === 'neon_auth_sign_up'
                    ? 'sign-up/email'
                    : method === 'neon_auth_sign_in'
                      ? 'sign-in/email'
                      : 'sign-out';
            const response = await fetch(`${env('NEON_AUTH_BASE_URL')}/${route}`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    origin: 'http://localhost:5173',
                    ...(typeof args.cookie === 'string' ? {cookie: args.cookie} : {}),
                },
                body: JSON.stringify(
                    method !== 'neon_auth_sign_out'
                        ? {
                              name: 'Tabularis',
                              email: text(args.email, 'email'),
                              password: text(args.password, 'password'),
                          }
                        : {},
                ),
                signal: timeout,
            });
            return {data: await json(response), cookies: response.headers.getSetCookie()};
        }
        case 'neon_function': {
            const response = await fetch(env('NEON_FUNCTION_HELLO_BASE_URL'), {signal: timeout});
            if (!response.ok) throw new Error(`Function returned HTTP ${response.status}`);
            return {status: response.status, body: await response.text()};
        }
        case 'neon_ai_models': {
            const catalog = (await gateway('models')) as {data?: unknown};
            const models = Array.isArray(catalog.data) ? catalog.data : [];
            return {
                models: models
                    .filter(
                        (model) =>
                            typeof model?.id === 'string' &&
                            model.enabled !== false &&
                            // Embedding and image-only models cannot answer a prompt.
                            (!Array.isArray(model.endpoints) ||
                                model.endpoints.includes('/v1/chat/completions')),
                    )
                    .map((model) => model.id as string),
            };
        }
        case 'neon_ai_complete':
            return readCompletion(
                await gateway('chat/completions', {
                    model: text(args.model, 'model'),
                    messages: [{role: 'user', content: text(args.prompt, 'prompt')}],
                    max_tokens: PROMPT_TOKEN_LIMIT,
                }),
            );
        case 'neon_storage_list':
        case 'neon_storage_buckets':
        case 'neon_storage_put':
        case 'neon_storage_get':
        case 'neon_storage_delete': {
            const Bucket = storageBucket(args.bucket);
            const s3 = new S3Client({
                endpoint: env('AWS_ENDPOINT_URL_S3'),
                region: env('AWS_REGION'),
                forcePathStyle: true,
                credentials: {
                    accessKeyId: env('AWS_ACCESS_KEY_ID'),
                    secretAccessKey: env('AWS_SECRET_ACCESS_KEY'),
                },
            });
            try {
                if (method === 'neon_storage_buckets') {
                    const result = await s3.send(new ListBucketsCommand({}), {
                        abortSignal: timeout,
                    });
                    return {
                        buckets: (result.Buckets ?? [])
                            .map((bucket) => bucket.Name)
                            .filter((name) => typeof name === 'string'),
                    };
                }
                if (method === 'neon_storage_list') {
                    if (
                        args.prefix !== undefined &&
                        (typeof args.prefix !== 'string' || Buffer.byteLength(args.prefix) > 1024)
                    )
                        throw new Error('Storage prefix must be at most 1024 bytes');
                    if (
                        args.continuationToken !== undefined &&
                        (typeof args.continuationToken !== 'string' ||
                            !args.continuationToken ||
                            args.continuationToken.length > 8192)
                    )
                        throw new Error('Invalid Storage continuation token');
                    const result = await s3.send(
                        new ListObjectsV2Command({
                            Bucket,
                            Prefix: args.prefix as string | undefined,
                            ContinuationToken: args.continuationToken as string | undefined,
                            MaxKeys: 200,
                        }),
                        {abortSignal: timeout},
                    );
                    if (
                        result.IsTruncated &&
                        (!result.NextContinuationToken ||
                            result.NextContinuationToken === args.continuationToken)
                    )
                        throw new Error('Storage returned an invalid continuation token');
                    return {
                        objects: result.Contents ?? [],
                        nextContinuationToken: result.IsTruncated
                            ? result.NextContinuationToken
                            : null,
                    };
                }
                const Key = text(args.key, 'key');
                if (method === 'neon_storage_put') {
                    await s3.send(
                        new PutObjectCommand({
                            Bucket,
                            Key,
                            Body: text(args.body, 'body'),
                            ContentType: 'text/plain',
                        }),
                        {abortSignal: timeout},
                    );
                    return {key: Key};
                }
                if (method === 'neon_storage_get')
                    return {
                        body: await readStorageText(
                            await s3.send(new GetObjectCommand({Bucket, Key}), {
                                abortSignal: timeout,
                            }),
                            timeout,
                        ),
                    };
                await s3.send(new DeleteObjectCommand({Bucket, Key}), {abortSignal: timeout});
                return null;
            } finally {
                s3.destroy();
            }
        }
        case 'neon_realtime_snapshot': {
            // This is a trusted local database tool, never a public query-sealing endpoint.
            const realtime = createRealtime({
                url: env('NEON_REALTIME_URL'),
                secret: env('NEON_REALTIME_SECRET'),
                db: decodeURIComponent(new URL(env('DATABASE_URL')).pathname.slice(1)),
            });
            try {
                const subscription = await realtime.subscribe(
                    rawSql<Record<string, unknown>>(text(args.query, 'query')),
                );
                const column = args.until !== undefined ? text(args.column, 'column') : '';
                let observedInitial = args.from === undefined;
                return await new Promise((resolve, reject) => {
                    const timer = setTimeout(
                        () => reject(new Error('Realtime snapshot timed out')),
                        30000,
                    );
                    const check = () => {
                        const snapshot = subscription.getSnapshot();
                        if (snapshot.status === 'error') {
                            clearTimeout(timer);
                            reject(snapshot.error);
                        } else if (snapshot.data !== undefined) {
                            if (!observedInitial) {
                                if (!snapshot.data.some((row) => row[column] === args.from)) {
                                    clearTimeout(timer);
                                    reject(new Error('Unexpected initial Realtime value'));
                                    return;
                                }
                                observedInitial = true;
                            }
                            if (
                                args.until === undefined ||
                                snapshot.data.some((row) => row[column] === args.until)
                            ) {
                                clearTimeout(timer);
                                resolve(snapshot.data);
                            }
                        }
                    };
                    subscription.onChange(check);
                    check();
                });
            } finally {
                realtime.close();
            }
        }
        default:
            throw new Error(`Unsupported Neon method: ${method}`);
    }
}
