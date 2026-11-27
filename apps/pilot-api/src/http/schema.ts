export function strictObjectSchema(
  required: readonly string[],
  properties: Readonly<Record<string, unknown>>,
) {
  return { type: 'object', additionalProperties: false, required, properties } as const;
}

const errorResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message', 'requestId'],
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
    requestId: { type: 'string' },
  },
} as const;

export const errorResponseSchemas = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  409: errorResponseSchema,
  429: errorResponseSchema,
  500: errorResponseSchema,
  502: errorResponseSchema,
  503: errorResponseSchema,
  504: errorResponseSchema,
} as const;

export const emptyBodySchema = strictObjectSchema([], {});
