import { isAbsolute, resolve } from 'node:path';

type ReportBlobReadEnvironment = Readonly<{
  PA_REPORT_BLOB_WRITE_SOCKET?: string | undefined;
  PA_REPORT_BLOB_READ_ROOT?: string | undefined;
  PA_REPORT_BLOB_BACKEND_ID?: string | undefined;
  PA_REPORT_BLOB_NAMESPACE_ID?: string | undefined;
}>;

export function parseReportBlobReadDeployment(environment: ReportBlobReadEnvironment) {
  const {
    PA_REPORT_BLOB_WRITE_SOCKET: socketPath,
    PA_REPORT_BLOB_READ_ROOT: root,
    PA_REPORT_BLOB_BACKEND_ID: backendId,
    PA_REPORT_BLOB_NAMESPACE_ID: namespaceId,
  } = environment;
  if (
    root === undefined &&
    backendId === undefined &&
    namespaceId === undefined &&
    socketPath === undefined
  )
    return undefined;
  if (
    typeof root !== 'string' ||
    !isAbsolute(root) ||
    root === '/' ||
    /\p{Cc}/u.test(root) ||
    resolve(root) !== root ||
    typeof backendId !== 'string' ||
    !/^[a-z][a-z0-9_-]{0,62}$/u.test(backendId) ||
    typeof namespaceId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(namespaceId)
  ) {
    throw new TypeError('Invalid local report object read configuration');
  }
  if (
    socketPath !== undefined &&
    (!isAbsolute(socketPath) ||
      resolve(socketPath) !== socketPath ||
      socketPath === '/' ||
      /\p{Cc}/u.test(socketPath) ||
      Buffer.byteLength(socketPath) > 103 ||
      socketPath === root ||
      socketPath.startsWith(root + '/'))
  ) {
    throw new TypeError('Invalid local report object write socket');
  }
  return Object.freeze({ root, backendId, namespaceId, ...(socketPath && { socketPath }) });
}
