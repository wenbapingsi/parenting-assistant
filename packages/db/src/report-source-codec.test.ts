import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FieldProtectionIntegrityError } from './field-protection.js';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { decodeReportSource, type ReportSourceIdentity } from './report-source-codec.js';

const metadata = {
  householdId: '00000000-0000-7000-8000-000000000001',
  reportId: '00000000-0000-7000-8000-000000000002',
  sourceByteSize: 26,
};

// Fixed synthetic PASQ1/PAF2 and keyed fingerprints from the pre-extraction field protector.
const fixtures = {
  asq3_report: {
    sourceFingerprint: 'cec23fd227dfb7587a5231528615730157aafa31b0612867a2f238df133b7bd5',
    container:
      'UEFTUTEBAAAAGgAAAEhQQUYyBHRlc3RqvqLRE3CzKoR4LyNrML6kM1mJC2s9iPX--KU0UIxholQ-1g5xrwyqUwhqgoGYmNgU9XDp47gvXRBEwq75VGg',
  },
  child_health_exam: {
    sourceFingerprint: 'c20725ab2026ada0e3d8fd21bab881c30172634ff03914a139b836a67012fca4',
    container:
      'UEFTUTEBAAAAGgAAAEhQQUYyBHRlc3S1u_00M4hwBrk3Z_nla7_BSdcBFC0urT8lWVjcZsf5SEA7Glgoikj9-MS-ptOOIBX6gc7RJi4eeNUeP5k8S5s',
  },
};

describe('report ciphertext compatibility', () => {
  let protector: NodeAes256GcmKeyringFieldProtector;
  beforeEach(() => {
    protector = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'test',
      fingerprintKeyId: 'test',
      keys: [{ keyId: 'test', masterKey: Buffer.alloc(32, 9) }],
    });
  });
  afterEach(() => protector.dispose());

  it.each(['asq3_report', 'child_health_exam'] as const)(
    'authenticates historical %s bytes',
    async (documentType) => {
      const { sourceFingerprint, container } = fixtures[documentType];
      const bytes = await decodeReportSource(
        protector,
        { ...metadata, documentType, sourceFingerprint },
        Buffer.from(container, 'base64url'),
      );
      try {
        expect(Buffer.from(bytes).toString()).toBe('%PDF-1.4\nsynthetic report\n');
      } finally {
        bytes.fill(0);
      }
    },
  );

  it.each([
    { householdId: '00000000-0000-7000-8000-000000000003' },
    { reportId: '00000000-0000-7000-8000-000000000004' },
    {
      documentType: 'child_health_exam',
      sourceFingerprint: fixtures.child_health_exam.sourceFingerprint,
    },
    { sourceByteSize: 25 },
    { sourceFingerprint: fixtures.child_health_exam.sourceFingerprint },
  ] satisfies Partial<ReportSourceIdentity>[])(
    'rejects metadata that belongs to another source: %j',
    async (overrides) => {
      const { container, sourceFingerprint } = fixtures.asq3_report;
      const identity: ReportSourceIdentity = {
        ...metadata,
        documentType: 'asq3_report',
        sourceFingerprint,
        ...overrides,
      };
      await expect(
        decodeReportSource(protector, identity, Buffer.from(container, 'base64url')),
      ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);
    },
  );
});
