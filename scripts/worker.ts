import { nativeImageDirection } from "../lib/native-image-direction";
import { workerLane, generationCycle } from "../lib/worker-lane";
import { generationInputs } from "../lib/generation-inputs";
import { OPENAI_IMAGE_PROMPT_LIMIT, validateOpenAIImagePrompt } from "../lib/providers/openai-input";
import {resolveSystemReferences,type SystemReference} from "../lib/system-resources";
import {engineConfiguration,requireEngine,propioxRuntime} from "../lib/generation-engines";
import {resolveStoredReferences,type StoredReference,type ResourceScope} from "../lib/resource-storage";
import {composePropiox,hybridDirectionPrompt,type CompositionResource} from "../lib/propiox";
import { oneFlyerBrief, extractFlyerCopy } from "../lib/flyer-copy";
import { exactFlyer } from "../lib/exact-flyer";
import { reasoningLevel, type ReasoningLevel } from "../lib/creative-level";
import { usableLayeredPlan, completePosterPrompt } from "../lib/creative-recovery";
import { artDirection } from "../lib/art-direction";
import {
  creativeConnection,
  capabilityFingerprint,
} from "../lib/provider-connections";
import { imageArguments } from "../lib/providers/schema";
import type { ModelCapability } from "../lib/providers";
import { randomUUID } from "node:crypto";
import {
  startJobHeartbeat,
  leaseCutoff,
  interruptedJobWhere,
} from "../lib/job-lease";
import { cleanupStorage } from "../lib/cleanup";
import { recordActivity } from "../lib/activity";
import { db } from "../lib/db";
import { configured } from "../lib/ai";
import { decryptKey } from "../lib/crypto";
import { adapter } from "../lib/providers";
import { store, remove, load, requireStorageSpace } from "../lib/storage";
import {
  prepareAuditThumbnail,
  captureAuditThumbnail,
  requireAuditSpace,
} from "../lib/visual-audit";
import { adaptImage } from "../lib/render";
import { AppError, demand } from "../lib/errors";
import {
  creativeBrief,
  planToDesign,
  renderDesign,
  designSchema,
  type Design,
} from "../lib/design";
import {
  logoBytes,
  publishVersion,
  accessibleVariation,
} from "../lib/versions";
type Snapshot = {
  engine?: "ai"|"propiox"|"hybrid";
  engineRevision?:number; subjectName?:string; localQuality?:string;localResolution?:string;
  systemReferences?:SystemReference[];storageReferences?:StoredReference[];resourceScopes?:ResourceScope[];
  imageQuality?:string; imageResolution?:string;
  prompt: string;
  brand?: {colors?: string[]}|null;
  mode: string;
  index: number;
  configRevision: number;
  creativeProvider?: string;
  creativeConnectionRevision?: number;
  imageCapabilityFingerprint?: string;
  creativeCapabilityFingerprint?: string;
  format: string;
  attachmentIds?: string[];
  renderMode?: "editable" | "flat";
  reasoningLevel?: ReasoningLevel;
  editVariationId?: string;
  expectedRevision?: number;
  editKind?: "background" | "full";
  sourceVariationId?: string;
};
export async function runOne(filter?: {
  id?: string;
  actorId?: string;
  deadlineMs?: number;
  background?: { batchId: string; runId: string; order?: boolean };
}) {
  let candidate = await db.generationJob.findFirst({
    where: {
      status: "PENDING",
      ...(filter?.id ? { id: filter.id } : {}),
      ...(filter?.actorId ? { actorId: filter.actorId } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
  if (
    candidate &&
    ((!filter?.background &&
      !!(candidate.snapshot as Record<string, unknown>).orderId) ||
      (await (
        await import("../lib/preview-approval")
      ).waitingForApproval(db, candidate)))
  ) {
    const id = await (
      await import("../lib/preview-approval")
    ).nextRunnableId({ ...filter, excludeOrders: !filter?.background });
    candidate = id
      ? await db.generationJob.findUnique({ where: { id } })
      : null;
  }
  if (!candidate) return false;
  const leaseToken = randomUUID();
  const claim = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(728291)`;
    const current = await tx.generationJob.findUnique({
      where: { id: candidate.id },
      select: { snapshot: true },
    });
    const snapshot = current?.snapshot as Record<string, unknown>;
    if (
      snapshot?.orderId &&
      (snapshot.orderId !== filter?.background?.batchId ||
        filter.background.order !== true)
    )
      return { count: 0 };
    if (filter?.background) {
      const { batchId, runId } = filter.background;
      // Serialize claim with pause. A pause acknowledged first prevents this dispatch.
      if (filter.background.order)
        await tx.$queryRaw`SELECT id FROM "GenerationOrder" WHERE id=${batchId} FOR UPDATE`;
      else
        await tx.$queryRaw`SELECT id FROM "BackgroundBatch" WHERE id=${batchId} FOR UPDATE`;
      const batch = filter.background.order
        ? await tx.generationOrder.findUnique({ where: { id: batchId } })
        : await tx.backgroundBatch.findUnique({ where: { id: batchId } });
      if (
        !batch ||
        batch.status !== "ACTIVE" ||
        batch.runId !== runId ||
        !(batch.jobIds as string[]).includes(candidate.id)
      )
        return { count: 0 };
    }
    if (
      snapshot?.orderId &&
      ["user-queue", "system-queue"].includes(String(snapshot.executionMode))
    ) {
      const orders = await tx.generationOrder.findMany({
        where: {
          requestKey: { startsWith: "order:" },
          status: { in: ["STARTING", "ACTIVE"] },
          ...(snapshot.executionMode === "user-queue"
            ? {
                actorId: (
                  await tx.generationOrder.findUniqueOrThrow({
                    where: { id: String(snapshot.orderId) },
                  })
                ).actorId,
              }
            : {}),
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, jobIds: true },
      });
      for (const order of orders) {
        if (order.id === snapshot.orderId) break;
        const earlier = await tx.generationJob.findMany({
          where: { id: { in: order.jobIds as string[] }, status: "PENDING" },
        });
        for (const job of earlier)
          if (
            !(await (
              await import("../lib/preview-approval")
            ).waitingForApproval(tx, job))
          )
            return { count: 0 };
      }
    }
    const active = await tx.generationJob.count({
      where: {
        status: "RUNNING",
        ...(snapshot?.executionMode === "system-queue"
          ? {}
          : {
              OR: [
                { actorId: candidate.actorId },
                {
                  snapshot: { path: ["executionMode"], equals: "system-queue" },
                },
              ],
            }),
      },
    });
    if (active) return { count: 0 };
    if (
      await (
        await import("../lib/preview-approval")
      ).waitingForApproval(tx, candidate)
    )
      return { count: 0 };
    return tx.generationJob.updateMany({
      where: { id: candidate.id, status: "PENDING" },
      data: {
        status: "RUNNING",
        startedAt: new Date(),
        leaseToken,
        heartbeatAt: new Date(),
      },
    });
  });
  if (!claim.count) return false;
  const heartbeat = startJobHeartbeat(candidate.id, leaseToken);
  const signal = filter?.deadlineMs
    ? AbortSignal.any([
        heartbeat.signal,
        AbortSignal.timeout(filter.deadlineMs),
      ])
    : heartbeat.signal;
  let called = false;
  let creativeUsage: unknown = null,imageUsage: unknown = null;
  const written: string[] = [];
  try {
    await requireAuditSpace();
    await requireStorageSpace();
    const s = candidate.snapshot as unknown as Snapshot;
    const engines=await engineConfiguration(),engine=requireEngine(engines,s.engine??"ai");
    // AI jobs remain governed by provider/credential revisions; retiring local modes does not change their authorization.
    const local=engine!=="ai",c=engine==="propiox"?propioxRuntime(engines):await configured(engine==="hybrid");
    demand(
      c.revision === s.configRevision,
      "La configuración cambió: vuelve a autorizar esta generación.",
    );
    const creative = engine==="propiox"?null:await creativeConnection(c);
    const imageCapability = (c.models as ModelCapability[]).find(
      (m) => m.kind === "image" && m.id === c.imageModel,
    )!;
    demand(
      !s.creativeProvider || s.creativeProvider === creative?.provider,
      "El proveedor creativo cambió. Vuelve a autorizar la generación.",
      409,
    );
    demand(
      !s.creativeConnectionRevision ||
        s.creativeConnectionRevision === creative?.revision,
      "La credencial creativa cambió. Vuelve a autorizar la generación.",
      409,
    );
    demand(
      local || !s.imageCapabilityFingerprint ||
        s.imageCapabilityFingerprint === capabilityFingerprint(imageCapability),
      "Las capacidades del modelo de imágenes cambiaron. Vuelve a revisar y autorizar la generación.",
      409,
    );
    demand(
      !s.creativeCapabilityFingerprint ||
        s.creativeCapabilityFingerprint ===
          capabilityFingerprint(creative!.model),
      "El modelo creativo cambió. Vuelve a revisar y autorizar la generación.",
      409,
    );
    if (engine === "ai" && (s.imageQuality || s.imageResolution)) {
      demand(!s.imageQuality || imageCapability.qualities.includes(s.imageQuality), "La calidad guardada del proyecto ya no es compatible.",409);
      demand(!s.imageResolution || imageCapability.resolutions.includes(s.imageResolution), "La resolución guardada del proyecto ya no es compatible.",409);
      c.quality = s.imageQuality ?? c.quality;
      c.resolution = s.imageResolution ?? c.resolution;
    }
    const checkReferences = (references: typeof images) => {
      if (engine === "ai") adapter(c.provider).validateImageOptions?.({ model: c.imageModel!, quality: c.quality, size: c.resolution, images: references });
      demand(
        !references.length || imageCapability.supportsReferences !== false,
        "Este modelo no admite las referencias seleccionadas. Elige un modelo compatible.",
      );
      if (imageCapability.binding)
        imageArguments({
          prompt: s.prompt,
          quality: c.quality,
          size: c.resolution,
          images: references,
          capability: imageCapability,
        });
    };
    const u = await db.user.findUnique({ where: { id: candidate.actorId } });
    demand(u?.status === "APPROVED", "La cuenta ya no está aprobada.");
    if (candidate.projectId !== "connection-test") {
      const { jobResourceAccess } = await import("../lib/auth");
      await jobResourceAccess(
        u,
        candidate,
        s.editVariationId ? "EDIT" : "GENERATE",
      );
    }
    const provider = engine==="propiox"?null:adapter(c.provider),
      key = engine==="propiox"?"":decryptKey(c.encryptedKey!);
    const nativeRefs = await db.attachment.findMany({
      where: { id: { in: s.attachmentIds ?? [] } },
    });
    demand(
      nativeRefs.length === new Set(s.attachmentIds ?? []).size,
      "Un adjunto fue eliminado. Revisa y vuelve a autorizar las instrucciones.",
    );
    const stored=[...await resolveStoredReferences(s.storageReferences??[],s.resourceScopes??[]),...await resolveSystemReferences(s.systemReferences??[],s.resourceScopes??[])];
    const clonedLogos:{id:string;name:string;mime:string;purpose:string;path:string;size:number}[]=[];
    const extraRefs=[];
    for(const resource of stored){
      if(/logo/i.test(resource.purpose)){
        const bytes=await load(resource.path),path=await store(bytes);written.push(path);
        const clone={id:randomUUID(),name:resource.name,mime:resource.mime,purpose:resource.purpose,path,size:bytes.length};clonedLogos.push(clone);extraRefs.push(clone);
      }else extraRefs.push(resource);
    }
    const refs=[...nativeRefs,...extraRefs];
    const { resources: resourceBuffers, images } = await generationInputs(refs, load);
    const renderLogos=async(doc:Design)=>{
      const ready=new Map(resourceBuffers.filter(a=>/logo/i.test(a.purpose)).map(a=>[a.id,a.bytes] as [string,Buffer]));
      const existing={...doc,layers:doc.layers.filter(l=>l.type!=="logo"||!ready.has(l.attachmentId))};
      return new Map([...(await logoBytes(existing)),...ready]);
    };
    let document: Design | null = null,
      backgroundPath: string | null = null,
      output: Buffer,
      creativePlan: string = "";
    let creativeRecovery = false;
    let creativeUnavailable = false;
    const scopedBrief=oneFlyerBrief(s.prompt,s.mode,s.index);
    const exactCopy=s.mode!=="Imagen"?extractFlyerCopy(scopedBrief,s.index):null;
    let literalCopy=false;
    if(local){
      const resources:CompositionResource[]=resourceBuffers.map(a=>({id:a.id,name:a.name,mime:a.mime,purpose:a.purpose,bytes:a.bytes,...("description" in a&&typeof a.description==="string"?{description:a.description}:{})}));
      // Validate usable inputs before any potentially billable planning call.
      demand(s.mode==="Texto"||resources.some(a=>!/logo/i.test(a.purpose)),"Vincula una fotografía o un fondo, o selecciona Solo texto.",409);
      if(engine==="hybrid"){
        await heartbeat.check();called=true;
        const plan=await adapter(creative!.provider).direct(decryptKey(creative!.encryptedKey),c.creativeModel!,hybridDirectionPrompt(s.subjectName??"",scopedBrief,resources),true,signal,"low",384);
        creativeUsage=plan.usage;creativePlan=plan.incomplete?"":plan.text.slice(0,2000);
      }
      const result=await composePropiox({subject:s.subjectName??"",prompt:scopedBrief,format:s.format,mode:s.mode,index:s.index,colors:s.brand?.colors,quality:s.localQuality??engines.quality,resolution:s.localResolution??engines.resolution,resources,direction:creativePlan});
      document=result.design;output=result.bytes;literalCopy=true;
      if(result.background){backgroundPath=await store(result.background);written.push(backgroundPath);}
    } else if (s.editVariationId) {
      const original = await accessibleVariation(u, s.editVariationId, "EDIT");
      demand(
        original.revision === s.expectedRevision,
        "El original cambió. Revisa la nueva versión antes de autorizar otra edición.",
      );
      const source = await db.imageVersion.findUniqueOrThrow({
        where: {
          variationId_number: {
            variationId: original.id,
            number: original.revision,
          },
        },
      });
      const preserve = s.editKind === "background";
      if (preserve) {
        demand(source.document, "El afiche no tiene capas independientes.");
        document = designSchema.parse(source.document);
      }
      const inputPath = preserve ? source.backgroundPath : source.path;
      const input = inputPath
        ? { bytes: await load(inputPath), mime: "image/png" }
        : null;
      checkReferences([...(input ? [input] : []), ...images]);
      if (c.provider === "openai") validateOpenAIImagePrompt(preserve
        ? `${s.prompt}\nEditar solo el fondo o fotografía. Sin textos, letras ni logos: estos se mantienen como capas independientes.` : s.prompt);
      await heartbeat.check();
      called = true;
      const result = await provider!.generate(key, {
        capability: imageCapability,
        signal,
        model: c.imageModel!,
        prompt: preserve
          ? `${s.prompt}\nEditar solo el fondo o fotografía. Sin textos, letras ni logos: estos se mantienen como capas independientes.`
          : s.prompt,
        quality: c.quality,
        size: c.resolution,
        images: [...(input ? [input] : []), ...images],
      });
      imageUsage = result.usage;
      if (document) {
        backgroundPath = await store(await adaptImage(result.bytes, s.format));
        written.push(backgroundPath);
        output = await renderDesign(
          document,
          await load(backgroundPath),
          await renderLogos(document),
        );
      } else output = await adaptImage(result.bytes, s.format);
    } else if(exactCopy){
      literalCopy=true;
      const normal=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/[^A-Z0-9]/g,"");
      const logos=refs.filter(a=>/logo/i.test(a.purpose)).flatMap(a=>{
        const label=exactCopy.brands.find(name=>{const words=name.split(/\s+/).filter(word=>!/^(de|la|el|del|los)$/i.test(word));const acronym=normal(words.map(word=>word[0]).join(""));return normal(a.name).includes(normal(name))||(acronym.length>=3&&a.name.toUpperCase().split(/[^A-Z0-9]+/).includes(acronym));});
        return exactCopy.brands.length&&!label?[]:[{id:a.id,name:a.name,label}];
      });
      const composition=await exactFlyer(exactCopy,s.format,s.mode,s.brand?.colors,logos,{index:s.index,brief:scopedBrief});
      document=composition.design;
      creativePlan=composition.backgroundPrompt;
      if(s.mode!=="Texto"){
        const visualImages=images.filter((_,index)=>!/logo/i.test(refs[index].purpose));
        checkReferences(visualImages);if(c.provider==="openai")validateOpenAIImagePrompt(composition.backgroundPrompt);await heartbeat.check();called=true;
        const result=await provider!.generate(key,{capability:imageCapability,signal,model:c.imageModel!,prompt:composition.backgroundPrompt,quality:c.quality,size:c.resolution,images:visualImages});
        imageUsage=result.usage;backgroundPath=await store(await adaptImage(result.bytes,s.format));written.push(backgroundPath);
      }
      output=await renderDesign(document,backgroundPath?await load(backgroundPath):null,await renderLogos(document));
    } else {
      const brief = artDirection(scopedBrief,s.mode,s.format,s.index,s.renderMode==="editable");
      if (c.provider === "openai" && s.renderMode !== "editable") validateOpenAIImagePrompt(brief);
      if (s.renderMode !== "editable" || s.mode !== "Texto")
        checkReferences(
          s.renderMode === "editable"
            ? images.filter((_, i) => !/logo/i.test(refs[i].purpose))
            : images,
        );
      await heartbeat.check();
      const directImage = s.renderMode !== "editable" && reasoningLevel(s.reasoningLevel) === "low";
      if (!directImage) called = true;
      const plan = directImage
        ? { text: "", usage: null, incomplete: false, unavailable: false }
        : await nativeImageDirection(
            {
              imageProvider: c.provider,
              imageModel: c.imageModel!,
              creativeProvider: creative!.provider,
              editable: s.renderMode === "editable",
            },
            () =>
              adapter(creative!.provider).direct(
                decryptKey(creative!.encryptedKey),
                c.creativeModel!,
                s.renderMode === "editable"
                  ? creativeBrief(
                      brief,
                      s.format,
                      refs
                        .filter((a) => /logo/i.test(a.purpose))
                        .map((a) => ({ id: a.id, name: a.name })),
                    )
                  : brief,
                s.renderMode === "editable",
                signal,
                reasoningLevel(s.reasoningLevel),
              ),
          );
      creativeUnavailable = plan.unavailable === true;
      creativePlan = plan.text;
      creativeUsage = plan.usage;
      const layeredPlan = s.renderMode === "editable" && !plan.incomplete
        ? usableLayeredPlan(plan.text, s.format, refs.filter(a => /logo/i.test(a.purpose)).map(a => a.id))
        : null;
      if (layeredPlan) {
        document = planToDesign(layeredPlan, s.format, refs.filter(a => /logo/i.test(a.purpose)).map(a => a.id));
        if (s.mode !== "Texto") {
          await heartbeat.check();
          const result = await provider!.generate(key, {
            capability: imageCapability,
            signal,
            model: c.imageModel!,
            prompt:
              layeredPlan.backgroundPrompt +
              "\nCrear solo el recurso visual de fondo. Sin letras, precios ni logotipos.",
            quality: c.quality,
            size: c.resolution,
            images: images.filter((_, i) => !/logo/i.test(refs[i].purpose)),
          });
          imageUsage = result.usage;
          backgroundPath = await store(
            await adaptImage(result.bytes, s.format),
          );
          written.push(backgroundPath);
        }
        output = await renderDesign(
          document,
          backgroundPath ? await load(backgroundPath) : null,
          await renderLogos(document),
        );
      } else {
        checkReferences(images);
        const completed = completePosterPrompt(
          artDirection(scopedBrief,s.mode,s.format,s.index,false),
          s.renderMode === "editable" ? "" : plan.text,
          plan.incomplete,
          c.provider === "openai" ? OPENAI_IMAGE_PROMPT_LIMIT : Infinity,
        );
        creativePlan = completed.prompt;
        creativeRecovery = completed.recovered && !directImage;
        await heartbeat.check();
        called = true;
        const result = await provider!.generate(key, {
          capability: imageCapability,
          signal,
          model: c.imageModel!,
          prompt: completed.prompt,
          quality: c.quality,
          size: c.resolution,
          images,
        });
        imageUsage = result.usage;
        output = await adaptImage(result.bytes, s.format);
      }
    }
    const path = await store(output);
    written.push(path);
    const auditThumbnail = await prepareAuditThumbnail(output);
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(728291)`;
      let publishedVariationId=s.editVariationId;
      const active = await tx.generationJob.updateMany({
        where: {
          id: candidate.id,
          status: "RUNNING",
          leaseToken,
          heartbeatAt: { gte: leaseCutoff() },
        },
        data: { heartbeatAt: new Date() },
      });
      demand(
        active.count,
        "El trabajo perdió su confirmación de actividad. Su resultado requiere revisión.",
        409,
      );
      if (s.editVariationId)
        await publishVersion(tx, {
          variationId: s.editVariationId,
          expectedRevision: s.expectedRevision!,
          actorId: candidate.actorId,
          path,
          backgroundPath,
          document,
          sourceJobId: candidate.id,
          action: "EDICION_IA",
          auditThumbnail,
        });
      else {
        const approvedBatch =
          !!(await import("../lib/preview-approval")).approvalGroup(
            candidate,
          ) &&
          (await (
            await import("../lib/preview-approval")
          ).groupApproved(tx, candidate));
        const v = await tx.variation.create({
          data: {
            jobId: candidate.id,
            ...(approvedBatch
              ? { reviewStatus: "APPROVED", permanent: true }
              : {}),
            subproductId: candidate.subproductId,
            path,
            model: engine==="hybrid"?`PropioX + ${c.creativeModel}`:c.imageModel!,
            expiresAt: new Date(Date.now() + 48 * 3600000),
          },
        });
        publishedVariationId=v.id;
        if (approvedBatch)
          await tx.libraryItem.create({
            data: { userId: candidate.actorId, variationId: v.id },
          });
        const version = await tx.imageVersion.create({
          data: {
            variationId: v.id,
            number: 1,
            path,
            backgroundPath,
            document: document
              ? JSON.parse(JSON.stringify(document))
              : undefined,
            actorId: candidate.actorId,
            sourceJobId: candidate.id,
          },
        });
        await captureAuditThumbnail(tx, version.id, auditThumbnail);
      }
      for(const logo of clonedLogos)await tx.attachment.create({data:{...logo,scope:"variation",resourceId:publishedVariationId!,text:""}});
      await tx.generationJob.update({
        where: { id: candidate.id },
        data: {
          status: "COMPLETED",
          leaseToken: null,
          heartbeatAt: null,
          completedAt: new Date(),
          snapshot: { ...s, creativePlan, ...(creativeUnavailable?{creativeUnavailable:true}:{}), ...(literalCopy?{literalCopy:true,renderedMode:"editable"}:{}), ...(creativeRecovery ? {creativeRecovery:"authorized-brief", renderedMode:"flat"} : {}) },
        },
      });
      await tx.usageLedger.update({
        where: { jobId: candidate.id },
        data: {
          status: "CONSUMED_ESTIMATE",
          ...(!called?{actualMicros:0n}:{}),
          usage: JSON.parse(
            JSON.stringify({ creative: creativeUsage, image: imageUsage }),
          ),
        },
      });
      await recordActivity(tx, {
        data: {
          actorId: candidate.actorId,
          action: "GENERACION_COMPLETADA",
          resourceId: candidate.id,
          ...(creativeUnavailable ? { detail: { creativeRecovery: "native-image-original-brief", creativeHTTPStatus: 404 } } : {}),
        },
      });
    });
  } catch (e) {
    // A lost COMMIT acknowledgement must never delete an already published image.
    // If the database is unavailable, preserve bytes until its state can be reviewed.
    const published = await db.imageVersion.count({
      where: { sourceJobId: candidate.id },
    });
    if (published) return true;
    for (const path of written) await remove(path).catch(() => {});
    const error =
      e instanceof AppError
        ? e.message
        : "No se pudo completar la generación. Revisa el estado del servidor.";
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(728291)`;
      const changed = await tx.generationJob.updateMany({
        where: { id: candidate.id, status: "RUNNING", leaseToken },
        data: {
          status: called ? "UNCERTAIN" : "FAILED",
          error,
          completedAt: new Date(),
          leaseToken: null,
          heartbeatAt: null,
        },
      });
      if (changed.count)
        await tx.usageLedger.updateMany({
          where: { jobId: candidate.id, status: "RESERVED" },
          data: { status: called ? "UNCERTAIN" : "RELEASED",...(creativeUsage||imageUsage?{usage:JSON.parse(JSON.stringify({creative:creativeUsage,image:imageUsage}))}:{}) },
        });
    });
  } finally {
    await heartbeat.stop();
  }

  return true;
}
export async function cleanupExpired(now = new Date()) {
  return (await cleanupStorage(now)).expired;
}
export async function recoverInterrupted(now = new Date()) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(728291)`;
    const where = interruptedJobWhere(now);
    const stale = await tx.generationJob.findMany({
      where,
      select: { id: true, actorId: true },
      take: 100,
      orderBy: { createdAt: "asc" },
    });
    let count = 0;
    for (const job of stale) {
      const updated = await tx.generationJob.updateMany({
        where: { AND: [{ id: job.id }, where] },
        data: {
          status: "UNCERTAIN",
          leaseToken: null,
          heartbeatAt: null,
          completedAt: now,
          error:
            "Operación interrumpida. Revisa el consumo del proveedor antes de volver a generar.",
        },
      });
      if (updated.count) {
        count += updated.count;
        await tx.usageLedger.updateMany({
          where: { jobId: job.id, status: "RESERVED" },
          data: { status: "UNCERTAIN" },
        });
        await recordActivity(tx, {
          data: {
            actorId: job.actorId,
            action: "TRABAJO_INTERRUMPIDO",
            resourceId: job.id,
          },
        });
      }
    }
    return count;
  });
}

async function main() {
  const maintenance = workerLane(300000, async () => {
    const { runMaintenance } = await import("../lib/maintenance");
    await runMaintenance("WORKER");
  });
  const meta = workerLane(15000, async () => {
    await (await import("../lib/meta-ads/service")).runDueSync(1);
  });
  const social = workerLane(15000, async () => {
    const publishing = await import("../lib/social-publishing/worker");
    await publishing.runSocialPublications();
    await publishing.cleanupSocialMedia();
  });
  let classroomWork: Promise<unknown> | null = null;
  let nextClassroomCheck = 0;
  while (true) {
    await recoverInterrupted();
    if (!classroomWork && Date.now() >= nextClassroomCheck) {
      classroomWork = (async () => {
        const rendered = await (await import("../lib/courses/render-jobs")).processOneRender();
        const uploaded = await (await import("../lib/courses/vimeo")).processOneVimeo();
        nextClassroomCheck = Date.now() + (rendered || uploaded ? 0 : 15000);
      })().catch(() => {}).finally(() => { classroomWork = null; });
    }
    // Jobs remain serial, with their existing approval/lease/budget fences.
    // Drain ready work without an artificial delay between successful images.
    if (!(await generationCycle([maintenance, meta, social], runOne)))
      await new Promise((r) => setTimeout(r, 1500));
  }
}
if (process.argv[1]?.endsWith("worker.ts"))
  main().catch(() => {
    process.stderr.write(
      "El worker se detuvo por un error de infraestructura.\n",
    );
    process.exit(1);
  });
