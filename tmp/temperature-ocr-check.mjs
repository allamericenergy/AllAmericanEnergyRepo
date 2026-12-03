import { readFileSync } from 'node:fs';
import {PDFParse} from 'pdf-parse';
import {createWorker} from 'tesseract.js';
import eng from '@tesseract.js-data/eng';
const worker=await createWorker('eng',1,{langPath:eng.langPath,gzip:true,cacheMethod:'none'});
await worker.setParameters({tessedit_pageseg_mode:'6'});
for(const file of ['E:/OneDriveRJ/RJ Consulting/RJConsultingDocuments - Documents/Archive/Eversource/EB-Folly Brook-51738300144-10-14-2026.pdf','E:/OneDriveRJ/RJ Consulting/RJConsultingDocuments - Documents/NewDocuments/EB-CT-Eversource/51885597096.pdf']) {
 const parser=new PDFParse({data:readFileSync(file)});
 const shot=(await parser.getScreenshot({partial:[1],scale:4,imageBuffer:true})).pages[0];
 const result=await worker.recognize(shot.data,{rectangle:{left:25*4,top:333*4,width:235*4,height:28*4}},{text:true,blocks:true});
 console.log(file,JSON.stringify(result.data));
 await parser.destroy();
}
await worker.terminate();
