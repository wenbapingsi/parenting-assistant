import { z } from 'zod';

import type { DataClassification } from './index.js';

export const MAX_KNOWLEDGE_QUERY_CHARACTERS = 4_000;
export const MAX_KNOWLEDGE_RETRIEVAL_CHUNKS = 12;
export const MAX_KNOWLEDGE_CHUNK_CHARACTERS = 24_000;

export const knowledgeRetrievalRequestSchema = z
  .object({
    query: z.string().trim().min(1).max(MAX_KNOWLEDGE_QUERY_CHARACTERS),
    limit: z.number().int().min(1).max(MAX_KNOWLEDGE_RETRIEVAL_CHUNKS),
    classification: z.enum(['synthetic', 'family_sensitive']),
    correlationId: z.string().min(1).max(128),
    timeoutMs: z.number().int().min(1).max(120_000),
    signal: z.custom<AbortSignal>((value) => value instanceof AbortSignal).optional(),
  })
  .strict();

export type KnowledgeRetrievalRequest = Readonly<{
  query: string;
  limit: number;
  classification: DataClassification;
  correlationId: string;
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type KnowledgeRetrievalChunk = Readonly<{
  id: string;
  scopeId: string;
  documentId: string;
  documentName: string;
  content: string;
  similarity: number;
  termSimilarity: number | null;
  vectorSimilarity: number | null;
}>;

export type KnowledgeRetrievalResult = Readonly<{
  provider: string;
  scopeId: string;
  total: number;
  chunks: readonly KnowledgeRetrievalChunk[];
  latencyMs: number;
  correlationId: string;
}>;

export interface KnowledgeRetrievalProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  retrieve(request: KnowledgeRetrievalRequest): Promise<KnowledgeRetrievalResult>;
}
