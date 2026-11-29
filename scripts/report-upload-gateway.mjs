import { createServer } from 'node:http';
import { readReportUploadSettings } from '@parenting-assistant/config/report-upload-settings';
import { ReportUploadGateway } from '@parenting-assistant/db/report-upload-transport';

try {
  const settings = await readReportUploadSettings(process.env.PA_REPORT_UPLOAD_CONFIG);
  const gateway = await ReportUploadGateway.open(settings);
  const server = createServer({ requestTimeout: 60_000, headersTimeout: 10_000 }, (req, res) => {
    gateway.handle(req, res);
  });
  server.on('error', () => {
    process.stderr.write('REPORT_UPLOAD_LISTENER_FAILED\n');
    process.exitCode = 1;
  });
  server.listen(settings.listenPort, '127.0.0.1', () =>
    process.stdout.write('REPORT_UPLOAD_LISTENER_READY\n'),
  );
  process.once('SIGTERM', () => server.close());
} catch {
  process.stderr.write('REPORT_UPLOAD_CONFIG_INVALID\n');
  process.exitCode = 1;
}
