/** Writes the files used during a live demo into docs/demo-files/. Run: npx tsx scripts/demo-files.ts */
import AdmZip from 'adm-zip';
import fs from 'node:fs';
import path from 'node:path';
import { makeDocx, makePdf } from '../tests/fixtures';

const out = path.join(__dirname, '..', '..', 'docs', 'demo-files');
fs.mkdirSync(out, { recursive: true });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

fs.writeFileSync(
  path.join(out, 'wayne-lease-signed.pdf'),
  makePdf('Wayne Logistics Warehouse Lease. Executed copy signed by Northstar Inc. and Wayne Logistics. Lease of 2,000 square metres in Phoenix. Rent review every two years. Break clause after twelve months. Repairing obligations on the tenant.'),
);

fs.writeFileSync(
  path.join(out, 'stark-maintenance-draft.pdf'),
  makePdf('Stark Industries Turbine Maintenance Services. Draft for review. Quarterly turbine maintenance at the Northstar plant. Response time of four hours for breakdowns. Service credits if uptime falls below 99 percent. Either party may terminate with 60 days notice.'),
);

const zip = new AdmZip();
zip.addFile('piedpiper-licence.pdf', makePdf('Pied Piper compression licence. Middle out compression for the media archive. Perpetual licence with annual maintenance. Escrow of source code. Limitation of liability.'));
zip.addFile('globex-training.docx', makeDocx('Globex Training Services. Onboarding training for 40 Globex staff. Two days on site. Cancellation fee within ten days.'));
fs.writeFileSync(path.join(out, 'import-documents.zip'), zip.toBuffer());

fs.writeFileSync(
  path.join(out, 'import-contracts.csv'),
  [
    'title*,contract_type*,counterparty*,reference_number,status,start_date,end_date,executed_date,value,currency,auto_renew,renewal_term_months,notice_period_days,tags,file_name',
    `Pied Piper Compression Licence,Vendor,Pied Piper Inc.,,active,${day(-90)},${day(275)},${day(-92)},18500,USD,yes,12,60,software;media,piedpiper-licence.pdf`,
    `Globex Training Services,Customer,Globex Corporation,,signed,${day(20)},${day(50)},${day(-1)},9600,USD,,,,training,globex-training.docx`,
    `Massive Dynamic Consulting,Vendor,Massive Dynamic,,draft,${day(30)},${day(395)},,64000,USD,,,30,consulting,`,
    `Broken example row,Spaceship,Nobody Ltd,,pending,2027-02-30,,,lots,,,,,,missing.pdf`,
  ].join('\n') + '\n',
);
console.log(`Demo files written to ${out}:`, fs.readdirSync(out).join(', '));
