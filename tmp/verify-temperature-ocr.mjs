import {readFileSync} from 'node:fs';
import {PDFParse} from 'pdf-parse';
import {readBillRows,extractBillFields} from '../apps/backend/src/pdf/bill-fields.js';
import {addTemperatureOcr} from '../apps/backend/src/pdf/temperature-ocr.js';
for(const [file,expected] of [['E:/OneDriveRJ/RJ Consulting/RJConsultingDocuments - Documents/Archive/Eversource/EB-Folly Brook-51738300144-10-14-2026.pdf',58],['E:/OneDriveRJ/RJ Consulting/RJConsultingDocuments - Documents/NewDocuments/EB-CT-Eversource/51885597096.pdf',59]]) {
 const bytes=readFileSync(file);const rows=await readBillRows(bytes);const result=extractBillFields(rows);const p=new PDFParse({data:bytes});
 await addTemperatureOcr(p,rows,result);await p.destroy();console.log(JSON.stringify({expected,temperature:result.bill.temperature,source:result.extraction.sources.temperature,issues:result.extraction.issues.filter(i=>i.field==='temperature')}));
 if(result.bill.temperature?.value!==expected)process.exitCode=1;
}
