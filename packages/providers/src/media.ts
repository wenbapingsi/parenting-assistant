import { z } from 'zod';

import type { DataClassification, ProviderMetadata } from './index.js';

export const MAX_SHORT_SPEECH_BYTES = 2 * 1024 * 1024;
export const MAX_SHORT_SPEECH_DURATION_MS = 60_000;
export const MAX_OCR_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TRANSCRIPT_CHARACTERS = 20_000;
export const MAX_OCR_DATA_CHARACTERS = 5_000_000;
export const MAX_OCR_CONTENT_CHARACTERS = 1_000_000;
export const MAX_OCR_WORDS = 50_000;
export const MAX_OCR_WORD_CHARACTERS = 10_000;
export const MAX_OCR_POLYGON_POINTS = 16;
export const MAX_OCR_COORDINATE_MAGNITUDE = 1_000_000;

export const OCR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/bmp', 'application/pdf'] as const;
export type OcrMimeType = (typeof OCR_MIME_TYPES)[number];

const correlationIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/u);

const mediaRequestBaseSchema = z
  .object({
    classification: z.enum(['synthetic', 'family_sensitive']),
    correlationId: correlationIdSchema,
    timeoutMs: z.number().int().min(1).max(120_000),
  })
  .strict();

export const speechRequestSchema = mediaRequestBaseSchema
  .extend({
    audio: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
    durationMs: z.number().int().positive(),
    format: z.enum(['pcm', 'wav', 'mp3']),
    sampleRate: z.union([z.literal(8_000), z.literal(16_000)]),
    enablePunctuation: z.boolean().optional(),
    enableInverseTextNormalization: z.boolean().optional(),
  })
  .strict();

export type SpeechRequest = Readonly<{
  audio: Uint8Array;
  durationMs: number;
  format: 'pcm' | 'wav' | 'mp3';
  sampleRate: 8_000 | 16_000;
  enablePunctuation?: boolean;
  enableInverseTextNormalization?: boolean;
  classification: DataClassification;
  correlationId: string;
  timeoutMs: number;
}>;

export type SpeechResult = Readonly<{
  transcript: string;
  metadata: ProviderMetadata;
}>;

export interface SpeechProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  transcribe(request: SpeechRequest): Promise<SpeechResult>;
}

export const ocrRequestSchema = mediaRequestBaseSchema
  .extend({
    image: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0),
    mimeType: z.enum(OCR_MIME_TYPES),
    signal: z.instanceof(AbortSignal).optional(),
  })
  .strict();

export type OcrRequest = Readonly<{
  image: Uint8Array;
  mimeType: OcrMimeType;
  classification: DataClassification;
  correlationId: string;
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type OcrPoint = Readonly<{
  x: number;
  y: number;
}>;

export type OcrWord = Readonly<{
  text: string;
  confidence?: number;
  polygon: readonly OcrPoint[];
  page?: number;
}>;

export type OcrResult = Readonly<{
  text: string;
  words: readonly OcrWord[];
  metadata: ProviderMetadata;
}>;

export type OcrProviderCapabilities = Readonly<{
  execution: 'local' | 'cloud';
  supportedMimeTypes: readonly OcrMimeType[];
  maxInputBytes: number;
  maxPages: number;
  pdfRasterDpi?: number;
  coordinateSpace: 'normalized-top-left' | 'pixel-top-left';
  requiresCredentials: boolean;
  sourceLeavesDevice: boolean;
}>;

export interface OcrProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  readonly capabilities: OcrProviderCapabilities;
  recognize(request: OcrRequest): Promise<OcrResult>;
}

export const nlsSuccessResponseSchema = z
  .object({
    status: z.literal(20_000_000),
    message: z.string().max(2_048).optional(),
    result: z.string().max(MAX_TRANSCRIPT_CHARACTERS),
    task_id: z.string().max(256).optional(),
  })
  .strip();

export const aliyunOcrDataSchema = z
  .object({
    content: z.string().max(MAX_OCR_CONTENT_CHARACTERS),
    prism_wordsInfo: z
      .array(
        z
          .object({
            word: z.string().max(MAX_OCR_WORD_CHARACTERS),
            prob: z.number().min(0).max(100).optional(),
            pos: z
              .array(
                z
                  .object({
                    x: z
                      .number()
                      .min(-MAX_OCR_COORDINATE_MAGNITUDE)
                      .max(MAX_OCR_COORDINATE_MAGNITUDE),
                    y: z
                      .number()
                      .min(-MAX_OCR_COORDINATE_MAGNITUDE)
                      .max(MAX_OCR_COORDINATE_MAGNITUDE),
                  })
                  .strip(),
              )
              .min(1)
              .max(MAX_OCR_POLYGON_POINTS)
              .optional(),
          })
          .strip(),
      )
      .max(MAX_OCR_WORDS)
      .optional(),
  })
  .strip();
