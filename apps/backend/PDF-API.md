# PDF extraction API

The ExtractPDF service is integrated into the CRM backend. No separate service is required.
Use Node.js 22.13 or newer. Install dependencies at the repository root with `npm install`.

Keep `pdf-parse` and `pdfjs-dist` pinned to compatible versions: `pdf-parse` 2.4.5
uses PDF.js 5.4.296. Both extraction passes must use that PDF.js version because
the Node worker is shared. Upgrade them together and run the PDF tests; mismatched
versions can report valid PDFs as damaged. Restart the backend after installing
updated dependencies so it reloads the parser and worker.

## Request

`POST /api/pdf/extract`

- Authenticate using the CRM's `Authorization: Bearer <access-token>` header.
- Send `multipart/form-data` with exactly one file field named `pdf`.
- Maximum size: 15 MB. Uploads are processed in memory, without saving files.

```sh
curl -X POST http://localhost:4000/api/pdf/extract \
  -H "Authorization: Bearer <access-token>" \
  -F "pdf=@bill.pdf"
```

In Postman, choose Body → form-data, set `pdf` to File, and select a PDF.

### Azure AI Vision OCR

For scanned or image-only bills, use `POST /api/pdf/extract-azure` with the same
authentication and multipart `pdf` field. Configure the backend with:

```env
AZURE_VISION_ENDPOINT=https://your-vision-resource.cognitiveservices.azure.com
AZURE_VISION_KEY=your-resource-key
AZURE_VISION_OCR_TIMEOUT_MS=60000
```

The endpoint sends the PDF binary to Azure Vision Read v3.2, polls the operation
until it succeeds, and passes the OCR lines through the same structured bill
extractor used by the local endpoint. Its response includes `bill`, `extraction`,
`text`, `lines`, `pages`, and `ocr: { provider, apiVersion }`. It returns 503 when
Azure Vision is not configured and 504 when OCR exceeds the configured timeout.

```sh
curl -X POST http://localhost:4000/api/pdf/extract-azure \
  -H "Authorization: Bearer <access-token>" \
  -F "pdf=@scanned-bill.pdf"
```

### Azure OpenAI model extraction

Use `POST /api/pdf/extract-openai` to send the PDF directly to a vision-capable
Azure OpenAI deployment through the Responses API. The endpoint uses strict Structured
Outputs and returns the same top-level `bill`, `extraction`, `text`, and
`pageCount` fields used by the dashboard result panel.

```env
AZURE_OPENAI_ENDPOINT=https://your-resource.openai.azure.com
AZURE_OPENAI_API_KEY=your-api-key
AZURE_OPENAI_DEPLOYMENT=your-vision-model-deployment
AZURE_OPENAI_PDF_TIMEOUT_MS=120000
```

```sh
curl -X POST http://localhost:4000/api/pdf/extract-openai \
  -H "Authorization: Bearer <access-token>" \
  -F "pdf=@bill.pdf"
```

The PDF is provided as a base64 `input_file` with high visual detail. API
response storage is disabled with `store: false`. `AZURE_OPENAI_DEPLOYMENT` is
the Azure deployment name, not merely the underlying model family name.

When the detected `billType` is `Gas`, the structured result additionally
returns the complete Gas field set used by the CRM: account and meter identifiers,
split service address, utility/product/rate, invoice totals and adjustments,
read dates and demand/usage, delivery and supply costs, taxes and fees, billing
metadata, second meter/autopay/group account values, storage volume, temperature
and degree days, and account/bill counts. Every Gas field is present in the model
schema and uses `null` when the source bill does not contain a reliable value.

Electricity bills are normalized to `billType: "Power"`. Power results include
the CRM's full electric field set: account/meter/address identifiers, invoice
totals, read dates, total/on-peak/off-peak kWh and kW quantities and costs,
delivery and public-benefit adjustments, supply and ESS charges, billing metadata,
lighting, taxes, solar production, and NE Bank beginning/ending on-peak and
off-peak balances. As with Gas fields, absent or uncertain values are `null`.

Water results include account/meter/address identifiers, invoice totals, read
dates, usage, water/sewer/fire service charges, compliance and other fees,
peak demand, billing adjustments, service fees, usage costs, sewer maintenance,
and sewer surcharge values. Every Water field is returned as a value or `null`.

## Response

Returns `fileName`, `sizeBytes`, `pageCount`, `bill`, `extraction`, `text`,
`lines`, `pages`, `metadata`, and `warnings`, preserving the ExtractPDF API format.
Bill fields include account number, service reference, meter number, address,
usage, demand, charges, supplier, rate, and billing dates when recognized.
`bill.billType` is `Power`, `Gas`, or `Water`, inferred from service labels and
usage units in the extracted text. Missing or conflicting evidence returns null
with a `billType` review issue. Shared units such as CCF alone do not establish a type.
`bill.temperature` contains the latest printed history temperature as
`{ month, value, unit }`. Month order determines the latest value, including
year rollover and descending histories. Units are `°F`, `°C`, or null when
not printed. Unreadable or conflicting temperature series return null with a
review note; unlabelled graph lines and usage values are not treated as temperatures.
For chart OCR, `bill.temperatureHistory` contains the month-temperature pairs in
their printed order. Months and temperatures are matched by horizontal position,
even when OCR returns them on separate lines. Bar heights are ignored because
they represent usage. A month whose temperature is not recognized confidently
is retained with a null value and produces a `temperatureHistory` review note.

Extraction runs in two isolated stages. The normal invoice extractor completes
all financial, account, service, usage, bill-type, and date fields from the PDF
text layer first. A separate chart-temperature module then renders only the
candidate Usage History chart at 2448 pixels wide, crops the chart label area,
and runs OCR on that high-resolution crop. The chart module receives no invoice
result object and returns only `temperature`, `temperatureHistory`, source
evidence, and chart review issues. Its merge step accepts only those temperature
keys, so failed chart OCR cannot replace financial fields.

Check `extraction.status`, `extraction.issues`, and the evidence in
`extraction.sources` before using extracted values. Missing or ambiguous values
are null. When text extraction finds a Usage History temperature label but cannot
read its values, a local Tesseract OCR fallback renders the nearby graph region.
It validates month order, column alignment, and recognition confidence before
filling `bill.temperature`; evidence is marked
`method: "local-ocr-position-matching"`.
The English OCR model is bundled as an npm dependency, so no document is sent to
an external service and no model download is needed at request time. Install
dependencies and rebuild/restart the backend when deploying this feature.
When a scanned chart has no readable PDF text label, the first three pages are
searched for a month row paired with `Avg. Temp.` or `Average Temperature`.
OCR is limited to three chart regions. Busy or failed
OCR leaves a review note while returning the other extracted bill fields.

Upload errors retain `{ "error": { "code": "...", "message": "..." } }`:
400 invalid upload, 413 oversized upload, 415 unsupported content,
422 unreadable or encrypted PDF. Authentication failures return the CRM's 401 response.

## Build and test

From the repository root:

```sh
npm run build --workspace apps/backend
npm run test:pdf --workspace apps/backend
```

The build copies the JavaScript extraction modules into `dist/pdf`.
Tests cover extraction rules, uploads, authentication, and CRM route mounting.
Two optional sample-bill tests skip when their private PDF fixtures are absent.

This integration adds the API only; it does not automatically create or update meters.
