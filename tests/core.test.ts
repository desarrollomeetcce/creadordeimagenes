import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encryptKey, decryptKey, maskKey } from "../lib/crypto";
import {
  effectiveSettings,
  resolveInstructions,
  validateDistribution,
  defaults,
} from "../lib/inheritance";
import { compatibleModels, providerError } from "../lib/providers";
import { validateUpload } from "../lib/uploads";
test("credenciales: cifrado autenticado, aleatorio, contextual y sin exposición", () => {
  process.env.AI_MASTER_KEY = randomBytes(32).toString("base64");
  const key = "sk-secreto-prueba-0123456789";
  const a = encryptKey(key),
    b = encryptKey(key);
  assert.notEqual(a, b);
  assert(!a.includes(key));
  assert.equal(decryptKey(a), key);
  assert.equal(maskKey(key), "••••••••6789");
  assert.throws(() => decryptKey(a, "otro-proveedor"));
  const pieces = a.split(".");
  pieces[3] = Buffer.from("alterado").toString("base64");
  assert.throws(() => decryptKey(pieces.join(".")));
  process.env.AI_MASTER_KEY = randomBytes(32).toString("base64");
  assert.throws(() => decryptKey(a));
});
test("no se aceptan claves maestras débiles ni se guarda sin cifrado", () => {
  process.env.AI_MASTER_KEY = "corta";
  assert.throws(() => encryptKey("secreto"));
});
test("herencia: Ecuador y USD 40 reemplazan el precio y mercado heredados", () => {
  const result = resolveInstructions([
    { name: "Proyecto", prompt: "Diseño institucional." },
    {
      name: "Categoría",
      prompt:
        "Todos los afiches serán para Perú. Mostrar Mensualidades Gratis. Pago único S/90. Precio pequeño.",
    },
    {
      name: "Subproducto",
      prompt:
        "Este diplomado será para Ecuador. El precio es USD 40. No utilizar logos gubernamentales exclusivos de Perú.",
    },
  ]);
  assert(!result.text.includes("S/90"));
  assert(!result.text.includes("serán para Perú"));
  assert(result.text.includes("USD 40"));
  assert(result.text.includes("Mensualidades Gratis"));
  assert(result.text.includes("No utilizar logos"));
  assert.equal(result.warnings.length, 0);
});
test("precios múltiples se revisan sin bloqueo y proyectos independientes no heredan educación", () => {
  const result = resolveInstructions([
    { name: "Subproducto", prompt: "Precio USD 40 o S/90." },
  ]);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.advisories.length, 1);
  assert(
    !resolveInstructions([
      { name: "Proyecto", prompt: "Vender cortinas." },
    ]).text.includes("Diplomados"),
  );
});
test("distribución de 10 afiches 3 texto + 7 imagen y límites por solicitud", () => {
  validateDistribution({
    ...defaults,
    count: 10,
    textCount: 3,
    imageTextCount: 7,
  });
  assert.throws(() =>
    validateDistribution({
      ...defaults,
      count: 10,
      textCount: 3,
      imageTextCount: 8,
    }),
  );
  assert.throws(() =>
    validateDistribution({ ...defaults, count: 13, imageTextCount: 13 }),
  );
  assert.throws(() =>
    validateDistribution({ ...defaults, textCount: -1, imageTextCount: 2 }),
  );
});
test("catálogo solo incluye modelos devueltos y compatibles, no modelos supuestos", () => {
  assert.deepEqual(compatibleModels([]), []);
  assert.deepEqual(compatibleModels(["desconocido"]), []);
  assert.deepEqual(
    compatibleModels(["gpt-image-1", "gpt-4.1-mini"]).map((x) => x.kind),
    ["image", "creative"],
  );
  assert(!providerError(401).includes("sk-"));
});
test("adjuntos: rechaza un ejecutable renombrado y no ejecuta HTML", async () => {
  await assert.rejects(
    validateUpload(new File(["<script>bad</script>"], "logo.png")),
  );
  await assert.rejects(
    validateUpload(new File(['<svg onload="bad()"/>'], "logo.svg")),
  );
  const result = await validateUpload(new File(["Precio USD 40"], "datos.txt"));
  assert.equal(result.text, "Precio USD 40");
  assert.equal(result.mime, "text/plain");
});
test("las proporciones se adaptan con márgenes, nunca deformación", async () => {
  const sharp = (await import("sharp")).default;
  const { adaptImage } = await import("../lib/render");
  const source = await sharp({
    create: { width: 100, height: 100, channels: 3, background: "#116655" },
  })
    .png()
    .toBuffer();
  for (const format of ["1:1", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16"]) {
    const b = await adaptImage(source, format);
    const meta = await sharp(b).metadata();
    const [w, h] = format.split(":").map(Number);
    assert.equal(meta.width! * h, meta.height! * w);
  }
});

test("adaptador OpenAI: petición real construida, catálogo limitado y errores sin secretos (transporte simulado)", async () => {
  const { adapter } = await import("../lib/providers");
  const p = adapter("openai");
  const original = globalThis.fetch;
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          data: [
            { id: "gpt-image-1" },
            { id: "gpt-4.1-mini" },
            { id: "incompatible" },
          ],
        }),
        { status: 200 },
      );
    };
    assert.equal((await p.listModels("clave-sintetica")).length, 2);
    assert.equal(calls[0].url, "https://api.openai.com/v1/models");
    const bytes = await (
      await import("sharp")
    )
      .default({
        create: { width: 32, height: 32, channels: 3, background: "#fff" },
      })
      .png()
      .toBuffer();
    globalThis.fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          data: [{ b64_json: bytes.toString("base64") }],
          usage: { input_tokens: 1 },
        }),
        { status: 200 },
      );
    };
    const r = await p.generate("clave-sintetica", {
      model: "gpt-image-1",
      prompt: "Prueba de contrato",
      quality: "low",
      size: "1024x1024",
    });
    assert(r.bytes.equals(bytes));
    assert.equal(calls[1].url, "https://api.openai.com/v1/images/generations");
    assert.equal(
      JSON.parse(calls[1].init!.body as string).model,
      "gpt-image-1",
    );
    await p.generate("clave-sintetica", {
      model: "gpt-image-1",
      prompt: "Referencia",
      quality: "low",
      size: "1024x1024",
      images: [{ bytes, mime: "image/png" }],
    });
    assert.equal(calls[2].url, "https://api.openai.com/v1/images/edits");
    assert(calls[2].init!.body instanceof FormData);
    assert.equal((calls[2].init!.body as FormData).getAll("image[]").length, 1);
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: "clave-sintetica" } }), {
        status: 401,
      });
    await assert.rejects(
      p.listModels("clave-sintetica"),
      (e) =>
        e instanceof Error &&
        e.message.includes("no es válida") &&
        !e.message.includes("clave-sintetica"),
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("documentos PDF y DOCX se extraen convencionalmente sin IA", async () => {
  const stream = "BT /F1 12 Tf 20 100 Td (Datos autorizados USD 40) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [o, obj] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${o + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((n) => String(n).padStart(10, "0") + " 00000 n ")
    .join(
      "\n",
    )}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const result = await validateUpload(new File([pdf], "datos.pdf"));
  assert(result.text.includes("USD 40"));
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    "word/document.xml",
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Datos autorizados USD 40</w:t></w:r></w:p></w:body></w:document>',
  );
  const docx = await validateUpload(
    new File(
      [new Uint8Array(await zip.generateAsync({ type: "nodebuffer" }))],
      "datos.docx",
    ),
  );
  assert(docx.text.includes("USD 40"));
});

test("importes en microUSD conservan seis decimales y precisión fuera del rango Number", async () => {
  const { usdMicros } = await import("../lib/usage-format");
  assert.equal(usdMicros(null), "No informado");
  assert.equal(usdMicros("0"), "0.000000");
  assert.equal(usdMicros("1"), "0.000001");
  assert.equal(usdMicros("9007199254740993"), "9007199254.740993");
  assert.equal(usdMicros(-1n), "-0.000001");
});

test("OpenAI 429 diferencia cuota y límite temporal sin exponer la respuesta del proveedor", async () => {
  const { adapter } = await import("../lib/providers");
  const prior = globalThis.fetch;
  try {
    for (const [code, expected] of [
      ["insufficient_quota", /no tiene cuota o saldo/],
      ["rate_limit_exceeded", /límite temporal/],
      ["other", /límite de uso o saldo/],
    ] as const) {
      globalThis.fetch = async () =>
        new Response(
          JSON.stringify({ error: { code, message: "NO MOSTRAR secreto" } }),
          { status: 429 },
        );
      await assert.rejects(
        adapter("openai").listModels("clave-sintetica"),
        (error) =>
          error instanceof Error &&
          expected.test(error.message) &&
          !error.message.includes("NO MOSTRAR"),
      );
    }
  } finally {
    globalThis.fetch = prior;
  }
});

test("importes de conciliación: decimales exactos y rechazo de formatos ambiguos", async () => {
  const { parseUsdMicros } = await import("../lib/usage-format");
  assert.equal(parseUsdMicros("0"), 0n);
  assert.equal(parseUsdMicros("0.000001"), 1n);
  assert.equal(parseUsdMicros("1,234567"), 1234567n);
  assert.equal(parseUsdMicros("999999999.999999"), 999999999999999n);
  for (const value of [
    "",
    "1e3",
    "-1",
    "+1",
    "1.0000001",
    "1,000.00",
    "01",
    "NaN",
    "1000000000",
  ])
    assert.equal(parseUsdMicros(value), null, value);
});

test("gasto diario del proveedor: fechas UTC, importes, paginación y rechazo sin datos inventados", async () => {
  const { billingRange, reportedMicros, openaiDailyCosts } =
    await import("../lib/provider-costs");
  assert.throws(() => billingRange("2026-02-30", "2026-03-01"));
  assert.throws(() => billingRange("2026-01-01", "2026-02-01"));
  assert.equal(reportedMicros("1.2345678").micros, 1234568n);
  assert.equal(reportedMicros("-0.0000005").micros, -1n);
  assert.equal(reportedMicros(1e-7).rounded, true);
  assert.throws(() => reportedMicros(null));
  const { start } = billingRange("2026-01-01", "2026-01-03");
  let calls = 0;
  const transport: typeof fetch = async (url, options) => {
    assert.equal(options?.method, undefined);
    assert.equal(options?.cache, "no-store");
    assert.equal(
      new Headers(options?.headers).get("Authorization"),
      "Bearer synthetic-key",
    );
    const query = new URL(String(url));
    assert.equal(query.pathname, "/v1/organization/costs");
    assert.equal(query.searchParams.get("bucket_width"), "1d");
    calls++;
    if (calls === 1)
      return Response.json({
        data: [
          {
            start_time: start,
            results: [{ amount: { currency: "usd", value: "0.1234567" } }],
          },
        ],
        has_more: true,
        next_page: "next",
      });
    assert.equal(query.searchParams.get("page"), "next");
    return Response.json({
      data: [{ start_time: start + 86400, results: [] }],
      has_more: false,
      next_page: null,
    });
  };
  const report = await openaiDailyCosts(
    "synthetic-key",
    "2026-01-01",
    "2026-01-03",
    transport,
  );
  assert.equal(calls, 2);
  assert.equal(report.totalMicros, "123457");
  assert.equal(report.rounded, true);
  assert.deepEqual(report.rows, [
    { day: "2026-01-01", micros: "123457" },
    { day: "2026-01-02", micros: null },
  ]);
  assert(!JSON.stringify(report).includes("synthetic-key"));
  await assert.rejects(
    openaiDailyCosts(
      "x",
      "2026-01-01",
      "2026-01-01",
      async () => new Response("private body", { status: 403 }),
    ),
    /administrativa/,
  );
  await assert.rejects(
    openaiDailyCosts("x", "2026-01-01", "2026-01-01", async () =>
      Response.json({
        data: [
          {
            start_time: start,
            results: [{ amount: { currency: "eur", value: 1 } }],
          },
        ],
      }),
    ),
    /moneda/,
  );
  const empty = await openaiDailyCosts(
    "x",
    "2026-01-01",
    "2026-01-01",
    async () => Response.json({ data: [] }),
  );
  assert.equal(empty.totalMicros, null);
  await assert.rejects(
    openaiDailyCosts("x", "2026-01-01", "2026-01-01", async () =>
      Response.json({
        data: [
          { start_time: start, results: [] },
          { start_time: start, results: [] },
        ],
      }),
    ),
    /repitió/,
  );
});

test("cola interactiva pausa después del actual y reanuda sin repetir intentos", async () => {
  const { InteractiveQueue } = await import("../lib/interactive-queue");
  const queue = new InteractiveQueue(() => {});
  queue.load(["a", "b", "c", "b"]);
  const attempts: string[] = [];
  let finish!: () => void;
  const first = queue.run(async (id) => {
    attempts.push(id);
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  assert.equal(queue.current, "a");
  queue.pause();
  await queue.run(async (id) => {
    attempts.push(id);
  }); // concurrent resume cannot dispatch
  finish();
  await first;
  assert.deepEqual(attempts, ["a"]);
  assert.deepEqual(queue.pending, ["b", "c"]);
  await queue.run(async (id) => {
    attempts.push(id);
  });
  assert.deepEqual(attempts, ["a", "b", "c"]);
  assert.equal(queue.running, false);
});

test("detener descarta los siguientes y conserva el intento en curso", async () => {
  const { InteractiveQueue } = await import("../lib/interactive-queue");
  const queue = new InteractiveQueue(() => {});
  queue.load(["a", "b", "c"]);
  const attempts: string[] = [];
  let finish!: () => void;
  const running = queue.run(async (id) => {
    attempts.push(id);
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
  });
  assert.deepEqual(queue.stop(), ["b", "c"]);
  assert.equal(queue.current, "a");
  finish();
  await running;
  await queue.run(async (id) => {
    attempts.push(id);
  });
  assert.deepEqual(attempts, ["a"]);
  assert.equal(queue.last, "a");
});

test("un cargo incierto interrumpe la cola y nunca se reintenta al reanudar", async () => {
  const { InteractiveQueue } = await import("../lib/interactive-queue");
  const queue = new InteractiveQueue(() => {});
  queue.load(["incierto", "siguiente"]);
  const attempts: string[] = [];
  await assert.rejects(
    queue.run(async (id) => {
      attempts.push(id);
      throw Error("resultado incierto");
    }),
    /incierto/,
  );
  assert.equal(queue.paused, true);
  await queue.run(async (id) => {
    attempts.push(id);
  });
  assert.deepEqual(attempts, ["incierto", "siguiente"]);
});


test("ofertas por etapas conservan promoción y mensualidad sin exigir un precio único",()=>{const result=resolveInstructions([{name:"Proyecto",prompt:"S/40 por los primeros 3 meses."},{name:"Subproducto",prompt:"Luego S/20 por mes. Mostrar ambos períodos."}]);assert(result.text.includes("S/40"));assert(result.text.includes("S/20"));assert.equal(result.warnings.length,0);const same=resolveInstructions([{name:"Subproducto",prompt:"S/40 por tres meses y luego S/20 mensuales."}]);assert.equal(same.warnings.length,0);assert(same.text.includes("S/40"));assert(same.text.includes("S/20"));});

test("políticas de instrucciones respetan desactivaciones sin borrar texto", async()=>{const {instructionUse}=await import("../lib/instruction-policy");assert.deepEqual(instructionUse({},{},{}),{project:true,product:true,subproduct:true});assert.equal(instructionUse({includeSelf:false},{},{includeProject:true}).project,false);assert.equal(instructionUse({},{includeProject:false},{}).project,false);assert.deepEqual(instructionUse({},{},{includeProject:false,includeProduct:false,includeSelf:false}),{project:false,product:false,subproduct:false});assert.equal(instructionUse({},{},{},false).product,false);});

test("acabado profesional por defecto, incluso para el editable heredado; capas solo al elegirlas",()=>{
 assert.equal(effectiveSettings({editable:true},{},true).editable,false);
 assert.equal(effectiveSettings({editable:true},{},true).designMode,"professional");
 assert.equal(effectiveSettings({designMode:"editable"},{},true).editable,true);
 assert.equal(effectiveSettings({designMode:"editable"},{designMode:"professional"},true).editable,false);
 assert.equal(effectiveSettings({designMode:"editable"},{},false).designMode,"professional");
});

test("Medio predeterminado y niveles de razonamiento siguen la herencia sin cambiar el acabado profesional",()=>{
 for(const level of ["low","medium","high"] as const){const value=effectiveSettings({reasoningLevel:level},null);assert.equal(value.reasoningLevel,level);assert.equal(value.designMode,"professional");}
 assert.equal(effectiveSettings({},{}).reasoningLevel,"medium");
 assert.equal(effectiveSettings({reasoningLevel:"high"},{reasoningLevel:"low"}).reasoningLevel,"low");
 assert.equal(effectiveSettings({reasoningLevel:"high"},{},false).reasoningLevel,"medium");
 assert.equal(effectiveSettings({reasoningLevel:"invalid"},{}).reasoningLevel,"medium");
});


test("recuperación de orden distingue muestra aprobada, pendientes y cargos inciertos sin ocultar el motivo",async()=>{
 const {orderRecovery,continuationError}=await import("../lib/order-recovery");
 const sample={status:"COMPLETED",snapshot:{previewFirst:true,index:0},variation:{reviewStatus:"APPROVED",deletedAt:null}},pending={status:"PENDING",snapshot:{previewFirst:true,index:1}};
 const r=orderRecovery("NEEDS_REVIEW",[sample,pending],"Error",true);assert.equal(r.canContinuePending,true);assert(r.error?.includes("interrumpió"));assert(r.recoveryHint?.includes("no se vuelven a generar"));
 assert.equal(orderRecovery("NEEDS_REVIEW",[{...sample,variation:{reviewStatus:"PENDING",deletedAt:null}},pending],null,true).canApproveSample,true);
 assert.equal(orderRecovery("NEEDS_REVIEW",[sample,pending],null,false).canContinuePending,false);
 for(const status of ["FAILED","UNCERTAIN","RUNNING"]){const blocked=orderRecovery("NEEDS_REVIEW",[sample,pending,{status,snapshot:{}}],null,true);assert.equal(blocked.canContinuePending,false);assert.equal(blocked.canApproveSample,false);}
 assert.equal(orderRecovery("STOPPED",[sample,{...pending,status:"UNCERTAIN",error:"Error anterior privado"}],null,true).error,null);
 assert.equal(orderRecovery("NEEDS_REVIEW",[sample,pending],"El OWNER debe guardar y verificar la conexión de IA.",true).needsConnectionReview,true);
 assert(!continuationError(new Error("SQL con un secreto sintético")).includes("secreto"));assert(continuationError(new Error("interno")).includes("ORDEN_CONTINUACION"));
});


test("Paginación de Biblioteca mezcla referencias y originales con empates, páginas profundas y fuentes vacías",async()=>{
 const {mergedPage}=await import("../lib/library-organization");
 for(const ascending of [true,false])for(const sizes of [[500,307],[0,27],[27,0],[0,0]]){
  const compare=(a:{id:string;createdAt:Date},b:{id:string;createdAt:Date})=>(a.createdAt.getTime()-b.createdAt.getTime())*(ascending?1:-1)||a.id.localeCompare(b.id);
  const a=Array.from({length:sizes[0]},(_,i)=>({id:"a"+i.toString().padStart(4,"0"),createdAt:new Date(1000*(i%100))})).sort(compare);
  const b=Array.from({length:sizes[1]},(_,i)=>({id:"b"+i.toString().padStart(4,"0"),createdAt:new Date(1000*(i%100))})).sort(compare);
  for(const offset of [0,1,24,25,400,806,807,999]){
   let reads=0;const read=(rows:typeof a)=>async(skip:number,take:number)=>{reads++;return rows.slice(skip,skip+take);};
   const result=await mergedPage(a.length,b.length,offset,25,ascending,read(a),read(b));
   assert.deepEqual(result,[...a,...b].sort(compare).slice(offset,offset+25));assert(reads<24);
  }
 }
});
test('generación solo con IA: motores locales retirados, herencia de carpetas y relevancia por tema',async()=>{
 const {requireEngine,engineDefaults}=await import('../lib/generation-engines');const {folderDescendants,storageRelevance}=await import('../lib/resource-storage');
 const retired={...engineDefaults,aiEnabled:false,propioxEnabled:true,defaultEngine:'propiox'};assert.equal(requireEngine(retired,undefined),'ai');assert.equal(requireEngine(engineDefaults,'ai'),'ai');for(const engine of ['propiox','hybrid'])assert.throws(()=>requireEngine(retired,engine),/se retiraron/);
 assert.deepEqual(folderDescendants([{id:'a',parentId:null},{id:'b',parentId:'a'},{id:'c',parentId:'b'},{id:'otro',parentId:null}],'a'),['a','b','c']);assert(storageRelevance('PSICOLOGÍA forense.png','','Psicología Forense')>storageRelevance('Ambiental.png','','Psicología Forense'));assert.equal(storageRelevance('Foto.png','Evaluación de psicología forense','PSICOLOGIA FORENSE'),2);
});
test('archivos de 1 GB: límite inclusivo y fragmentos acotados sin reservar buffers grandes',async()=>{
 const {maxResourceFileBytes,uploadChunkBytes,expectedChunkBytes,resourceFilename,largeFileMime}=await import('../lib/large-upload-limits');assert.equal(maxResourceFileBytes,1073741824);assert.equal(expectedChunkBytes(maxResourceFileBytes,511),uploadChunkBytes);assert.equal(expectedChunkBytes(maxResourceFileBytes,512),0);assert.equal(expectedChunkBytes(maxResourceFileBytes+1,0),0);assert.equal(expectedChunkBytes(uploadChunkBytes+7,1),7);assert.equal(resourceFilename('carpeta/subcarpeta/referencia.png'),'referencia.png');assert.equal(largeFileMime('documento.pdf'),'application/pdf');assert.equal(largeFileMime('activo.html'),null);
});

test('Legal: contacto por formulario, responsable real y validación de textos sin exigir correo público',async()=>{const {defaultLegal,legalSchema,legalReady}=await import('../lib/legal-content');assert.equal(defaultLegal.operatorName,'CAMARA NACIONAL DE NEGOCIOS SAC');assert(legalReady(defaultLegal));assert.equal(defaultLegal.contactEmail,'');assert(defaultLegal.privacyText.includes('formulario público'));assert(defaultLegal.deletionText.includes('código privado'));assert(!legalReady({...defaultLegal,operatorName:''}));assert(!legalSchema.safeParse({...defaultLegal,contactEmail:'incorrecto'}).success);assert(!legalSchema.safeParse({...defaultLegal,privacyText:'corto'}).success);assert(!legalSchema.safeParse({...defaultLegal,html:'<script>'}).success);});

test('HTTP cliente: JSON válido preservado y respuestas vacías, HTML o truncadas nunca confirman operaciones', async()=>{
  const {readJsonResponse}=await import('../lib/http-response');
  assert.deepEqual(await readJsonResponse(Response.json({ok:true,spend:'10.50'})),{ok:true,spend:'10.50'});
  await assert.rejects(()=>readJsonResponse(Response.json({error:'Cuota de Meta en espera'},{status:429})),/^Error: Cuota de Meta en espera$/);
  for(const [status,body] of [[200,''],[502,''],[504,'<html>Gateway secreto</html>'],[200,'{"ok":'],[503,' ']] as const){
    await assert.rejects(()=>readJsonResponse(new Response(body,{status}), undefined, "PATCH"),e=>e instanceof Error && e.message.includes(`HTTP ${status}`)&&e.message.includes('No se confirmó el resultado')&&!e.message.includes('secreto')&&!e.message.includes('Unexpected'));
  }
  await assert.rejects(()=>readJsonResponse(Response.json({error:null},{status:500}),'Consulta fallida'),/Consulta fallida \(HTTP 500\)/);
  const abort=new DOMException('Cancelado','AbortError');
  await assert.rejects(()=>readJsonResponse({status:200,text:async()=>{throw abort}} as unknown as Response),e=>e===abort);
  await assert.rejects(()=>readJsonResponse({status:200,text:async()=>{throw Error('detalle privado de conexión')}} as unknown as Response),e=>e instanceof Error&&e.message.includes('respuesta vacía o incompleta')&&!e.message.includes('privado'));
});

test('Meta HTTP: un reintento GET transitorio, sin repetir acciones, permisos, cuotas ni abortos',async()=>{
 const {fetchJsonResponse}=await import('../lib/http-response');const original=globalThis.fetch;let calls=0;
 try{
  globalThis.fetch=async()=>{calls++;return calls===1?new Response('',{status:200}):Response.json({ok:true});};assert.deepEqual(await fetchJsonResponse('/api/meta-ads/accounts'),{ok:true});assert.equal(calls,2);
  calls=0;globalThis.fetch=async()=>{calls++;return new Response('',{status:502});};await assert.rejects(()=>fetchJsonResponse('/api/meta-ads/accounts'));assert.equal(calls,2);
  for(const method of ['POST','PATCH','DELETE']){calls=0;await assert.rejects(()=>fetchJsonResponse('/api/meta-ads/objects/1/alias',{method}),/No se confirmó el resultado/);assert.equal(calls,1);}
  for(const status of [401,403,429]){calls=0;globalThis.fetch=async()=>{calls++;return Response.json({error:'Acceso o cuota'},{status});};await assert.rejects(()=>fetchJsonResponse('/api/meta-ads/accounts'),/Acceso o cuota/);assert.equal(calls,1);}
  calls=0;globalThis.fetch=async()=>{calls++;return new Response('',{status:503});};await assert.rejects(()=>fetchJsonResponse('/api/other'));assert.equal(calls,1);
  calls=0;const controller=new AbortController();globalThis.fetch=async()=>{calls++;controller.abort();return new Response('',{status:502});};await assert.rejects(()=>fetchJsonResponse('/api/meta-ads/accounts',{signal:controller.signal}));assert.equal(calls,1);
 }finally{globalThis.fetch=original;}
});

test("diagnóstico de generación: solo intentos fallidos y metadatos públicos acotados", async () => {
  const {generationDiagnostics,openAIRejection} = await import("../lib/generation-diagnostics");
  const snapshot = {imageProvider:"openai",imageModel:"gpt-image-1",creativeProvider:"openai",creativeModel:"gpt-5-mini",prompt:"privado",encryptedKey:"secreto",attachmentIds:["privado"]};
  const failed = {id:"job-failed",status:"UNCERTAIN",error:"Error seguro",snapshot};
  assert.deepEqual(generationDiagnostics([{...failed,status:"COMPLETED"},failed]),[{jobId:"job-failed",status:"UNCERTAIN",error:"Error seguro",imageProvider:"openai",imageModel:"gpt-image-1",creativeProvider:"openai",creativeModel:"gpt-5-mini"}]);
  assert.equal(generationDiagnostics(Array.from({length:20},()=>failed)).length,5);
  assert.equal(generationDiagnostics([{...failed,snapshot:null}])[0].imageModel,null);
  assert.equal(generationDiagnostics([{...failed,snapshot:{imageModel:"<script>"}}])[0].imageModel,null);
  assert.equal(openAIRejection(500,"unsupported_parameter","size"),null);
  assert.equal(openAIRejection(400,"secret-key","private prompt"),null);
  assert.match(openAIRejection(404,"model_not_found")!,/no tiene acceso/);
});

test("prompt de imagen: conserva íntegro el brief cuando la dirección opcional excede el límite",async()=>{
 const {completePosterPrompt}=await import("../lib/creative-recovery");
 const {validateOpenAIImagePrompt,promptCharacters}=await import("../lib/providers/openai-input");
 const brief="Instrucciones comerciales autorizadas. "+"a".repeat(31000);
 const result=completePosterPrompt(brief,"b".repeat(2000),false,32000);
 assert.equal(result.prompt,brief);assert.equal(result.recovered,true);validateOpenAIImagePrompt(result.prompt);
 assert(completePosterPrompt(brief,"b".repeat(2000)).prompt.length>32000);
 assert.equal(promptCharacters("😀"),1);assert.doesNotThrow(()=>validateOpenAIImagePrompt("😀".repeat(32000)));
 assert.throws(()=>validateOpenAIImagePrompt("a".repeat(32001)),/No se recortó tu contenido/);
 assert.throws(()=>validateOpenAIImagePrompt(""),/vacías/);
});

test('estudio: presupuesto por moneda, plantillas y plan de dos públicos sin activación prematura',async()=>{
 const {campaignConfigSchema,minorBudget,campaignText,launchPlan,launchSummary,audienceTargeting}=await import('../lib/creative-studio/campaign-policy');
 const c=campaignConfigSchema.parse({accountId:'123',pageId:'456',country:'UY',whatsapp:'+59899999999',dailyBudget:12.5,body:'Diplomado {diplomado} en {pais}',headline:'{codigo} {producto}',code:'ACERO UR',audiences:[{name:'General'},{name:'Otro',ageMin:25}]});
 assert.equal(c.targetStatus,'PAUSED');assert.equal(minorBudget(12.5,'PEN'),1250);assert.equal(minorBudget(100,'JPY'),100);assert.throws(()=>minorBudget(1.001,'PEN'));
 assert(!campaignConfigSchema.safeParse({...c,dailyBudget:0}).success);
 const items=[{subproductId:'s',name:'EIA',variationIds:['v1','v2']}];assert.equal(campaignText(c.headline,items[0],c),'ACERO UR EIA');assert.equal(launchSummary(items,c).ads,4);
 assert(!launchPlan(items,false).some(s=>s.kind==='ACTIVATE'));
 const plan=launchPlan(items,true),firstActive=plan.findIndex(s=>s.kind==='ACTIVATE');assert(firstActive>plan.findIndex(s=>s.kind==='VERIFY'));assert.equal(plan.at(-1)!.kind,'VERIFY_LIVE');
 const targeting=audienceTargeting(c,0,{geo_locations:{countries:['PE']}});assert.deepEqual(targeting.geo_locations,{countries:['UY']});assert.equal(targeting.targeting_automation.advantage_audience,1);
});

test("Meta studio pages: directories are combined, pagination is bounded and failures remain visible", async () => {
 const {discoverCampaignPages}=await import("../lib/creative-studio/pages");
 const calls:string[]=[];
 const result=await discoverCampaignPages(async(edge,after)=>{calls.push(edge+":"+(after??""));return edge==="promote_pages"?{data:[]} : after?{data:[{id:"2",name:"Second"}]}:{data:[{id:"1",name:"First"}],paging:{next:"untrusted URL never followed",cursors:{after:"cursor"}}}});
 assert.deepEqual(result.data.map(p=>p.id),["1","2"]);assert.deepEqual(calls,["promote_pages:","pages:","pages:cursor","assigned_pages:","assigned_pages:cursor"]);
 let count=0;const direct=await discoverCampaignPages(async()=>{count++;return{data:[{id:"3",name:"Authorized"}]}});assert.equal(direct.data.length,1);assert.equal(count,3);
 await assert.rejects(discoverCampaignPages(async()=>{throw Error("missing permission")}),/missing permission/);
 let bounded=0;const limit=await discoverCampaignPages(async()=>({data:[{id:String(++bounded)}],paging:{next:true,cursors:{after:String(bounded)}}}));assert.equal(bounded,50);assert.equal(limit.paging?.next,true);
});


test("Meta studio: system-user assigned pages are discovered after empty user directories", async () => {
 const { discoverCampaignPages } = await import("../lib/creative-studio/pages");
 const calls: string[] = []; const result = await discoverCampaignPages(async edge => { calls.push(edge); return { data: edge === "assigned_pages" ? [{ id: "54321", name: "Assigned" }] : [] }; });
 assert.deepEqual(calls, ["promote_pages", "pages", "assigned_pages"]); assert.equal(result.data[0].id, "54321");
});


import {suggestedGroupNames,groupCreationName,compactCountryHidden} from "../lib/meta-ads/inventory-inline-policy";
test("Integrated groups suggest missing numbers and preserve compact country visibility",()=>{
 assert.deepEqual(suggestedGroupNames(["Grupo 1","Grupo 2","Grupo 4","Grupo 20"]),["Grupo 3","Grupo 5","Grupo 6"]);
 assert.equal(groupCreationName("  9  "),"Grupo 9");assert.equal(groupCreationName("Grupo Salud"),"Grupo Salud");
 assert.equal(compactCountryHidden(["country:t:CO:activation"],"t:CO"),false);
 assert.equal(compactCountryHidden(["activation","factor","status"].map(k=>"country:t:CO:"+k),"t:CO"),true);
 assert.equal(compactCountryHidden(["country:t:CO:compact"],"t:CO"),true);
});


test("Page discovery stops on quota/auth and separates provider failures from permissions",async()=>{
 const {discoverCampaignPages}=await import("../lib/creative-studio/pages");const {campaignPageIssue}=await import("../lib/creative-studio/page-errors");const {MetaGraphError}=await import("../lib/meta-ads/graph-error");
 const make=(code:number)=>new MetaGraphError(400,{error:{code,message:"safe"}},"",{version:"v23.0",endpoint:"pages",fields:"id,name"});
 for(const code of [4,17,190]){let count=0;const error=make(code);await assert.rejects(discoverCampaignPages(async()=>{count++;throw error}));assert.equal(count,1);assert.equal(campaignPageIssue(error).kind,code===190?"AUTH":"RATE_LIMIT")}
 const quota=make(4);quota.retryAt=new Date("2026-11-05T23:00:00Z");assert.equal(campaignPageIssue(quota).retryAt,"2026-11-05T23:00:00.000Z");assert.equal(campaignPageIssue(make(200)).kind,"PERMISSION");assert.equal(campaignPageIssue(Error("temporary network")).kind,"UNAVAILABLE");
});
