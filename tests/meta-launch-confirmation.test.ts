import test from "node:test";
import assert from "node:assert/strict";
import { db } from "../lib/db";
import { encryptKey } from "../lib/crypto";
import { MetaReader } from "../lib/meta-ads/provider";
import { authorizeFinancialRequest } from "../lib/meta-ads/financial-access";
import { campaignConfigSchema } from "../lib/creative-studio/campaign-policy";
import { tickLaunch, resumeLaunchWait, launchHistory } from "../lib/creative-studio/campaigns";

test("financial permission checks use the supplied transaction and still reject revoked edit permission", async () => {
  let role = "OWNER", permission = "EDIT", reads = 0;
  const tx: any = {
    user: { findUnique: async () => { reads++; return { role, status: "APPROVED", effectivenessGrants: [{scope:"ALL",permission}] }; } },
    metaAliasTable: { findMany: async () => [] },
  };
  const original = db.user.findUnique;
  db.user.findUnique = (async () => { throw Error("A second connection must not be opened inside receipt persistence"); }) as any;
  try {
    for (role of ["OWNER", "USER"])
      await authorizeFinancialRequest({id:"actor",role},"inventory/sheet-activation","PATCH",new URLSearchParams(),{listId:"list",tableId:"table"},"TAB:list",tx);
    permission = "VIEW";
    await assert.rejects(authorizeFinancialRequest({id:"actor",role},"inventory/sheet-activation","PATCH",new URLSearchParams(),{},"TAB:list",tx),(error:any)=>error.status===403);
    assert.equal(reads,3);
  } finally { db.user.findUnique = original; }
});

test("real launch confirmation preserves receipts, exposes confirmed IDs and keeps uncertain creations blocked", async (t) => {
  const restore: Array<() => void> = [];
  const stub = (target:any,key:string,value:any) => { const old=target[key]; restore.push(()=>{target[key]=old;});target[key]=value; };
  const originalKey=process.env.AI_MASTER_KEY, originalFetch=globalThis.fetch;
  process.env.AI_MASTER_KEY=Buffer.alloc(32,37).toString("base64");
  const actor={id:"owner",role:"OWNER"}, user={...actor,status:"APPROVED",name:"QA",effectivenessGrants:[]};
  const connection={id:"conn",ownerId:actor.id,revision:1,transport:"API",apiVersion:"v26.0",verifiedAt:new Date(),disconnectedAt:null,tokenExpiresAt:null,authMethod:"MANUAL",encryptedToken:encryptKey("synthetic-launch-token","meta:conn")};
  const account={id:"1",connectionId:"conn",connection,grants:[]};
  const config={...campaignConfigSchema.parse({accountId:"1",pageId:"2",country:"MX",dailyBudget:10,objective:"TRAFFIC",website:"https://example.test",body:"Texto",headline:"{diplomado}",audiences:[{name:"Público 1"}]}),currency:"PEN",minorBudget:1000,variationRevisions:{}};
  const campaigns=[{subproductId:"sub",name:"Curso",variationIds:["variation"]}];
  let row:any, requests=0, imports=0, audit=0;
  const completedCampaign={key:"campaign:0",kind:"CAMPAIGN",campaign:0,state:"DONE",receipt:{id:"123"}};
  const fresh = () => { requests=imports=audit=0; row={id:"launch",actorId:actor.id,categoryId:"category",accountId:"1",connectionId:"conn",connectionRevision:1,status:"PUBLISHING",revision:1,error:null,config,campaigns,createdAt:new Date(),updatedAt:new Date(),steps:[completedCampaign,{key:"verify:0",kind:"VERIFY",campaign:0,state:"PENDING"}]}; };
  const update = async ({where,data}:any) => {
    if(where.revision!==undefined && where.revision!==row.revision || where.status && where.status!==row.status) return {count:0};
    const copy=structuredClone(data); if(copy.revision?.increment) copy.revision=row.revision+copy.revision.increment;
    Object.assign(row,copy);return {count:1};
  };
  const tx:any={
    $executeRaw:async()=>0,
    user:{findUnique:async()=>user},
    rateLimit:{findUnique:async()=>null,upsert:async()=>({})},
    creativeMetaLaunch:{updateMany:async()=>{throw Error("transaction options not bound");}},
    metaAdObject:{findUnique:async()=>null,upsert:async({create}:any)=>{imports++;assert.equal(create.id,"123");assert.equal(create.accountId,"1");return create;}},
    variation:{findMany:async()=>[]},
    auditEvent:{create:async()=>{audit++;return {}; }},
  };
  stub(db.user,"findUnique",async()=>user);
  stub(db.user,"findFirst",async()=>user);
  stub(db.category,"findFirst",async()=>({id:"category"}));
  stub(db.metaWorkspaceSharing,"findUnique",async()=>({primaryAccountIds:["1"]}));
  stub(db.metaAdAccount,"findFirst",async()=>account);
  stub(db.metaConnection,"findUniqueOrThrow",async()=>connection);
  stub(db.creativeMetaLaunch,"findUnique",async()=>structuredClone(row));
  stub(db.creativeMetaLaunch,"updateMany",update);
  stub(db,"$queryRaw",async()=>[structuredClone(row)]);
  stub(db,"$transaction",async(fn:any,options:any)=>{
    tx.creativeMetaLaunch.updateMany=async(query:any)=>{assert(options?.timeout>=45000,"multi-object receipt must not use Prisma's 5-second default");return update(query);};
    return fn(tx);
  });
  stub(MetaReader.prototype,"launchRequest",async(_account:any,edge:any,body:any,id:any)=>{
    requests++;assert.equal(edge,"object");assert.equal(body,undefined,"recovering a verification never replays a creation POST");assert.equal(id,"123");
    return {id:"123",account_id:"1",objective:"OUTCOME_TRAFFIC",daily_budget:"1000",status:"PAUSED",effective_status:"PAUSED"};
  });
  globalThis.fetch=async()=>{throw Error("No live Meta or database calls");};
  try {
    await t.test("confirmed campaign is persisted with a bounded transaction budget",async()=>{
      fresh();const result=await tickLaunch(actor,"launch");
      assert.equal(result.status,"PUBLISHED");assert.equal(imports,1);assert.equal(audit,1);assert.equal(requests,1);
      assert.equal(result.createdCampaigns[0].id,"123");
    });
    await t.test("interrupted verification resumes the same plan and never recreates its campaign",async()=>{
      fresh();row.steps[1].state="RUNNING";row.steps[1].startedAt=new Date(Date.now()-100000).toISOString();
      const interrupted=await tickLaunch(actor,"launch");
      assert.equal(interrupted.status,"NEEDS_REVIEW");assert.equal(interrupted.canResumeVerification,true);assert.equal(requests,0);
      await resumeLaunchWait(actor,"launch",{revision:row.revision});
      const result=await tickLaunch(actor,"launch");
      assert.equal(result.status,"PUBLISHED");assert.equal(requests,1);assert.equal(imports,1);
    });
    await t.test("interrupted campaign creation remains blocked without a confirmed remote ID",async()=>{
      fresh();row.steps=[{key:"campaign:0",kind:"CAMPAIGN",campaign:0,state:"RUNNING",startedAt:new Date(Date.now()-100000).toISOString()}];
      const result=await tickLaunch(actor,"launch");
      assert.equal(result.status,"NEEDS_REVIEW");assert.equal(result.canResumeVerification,false);assert.equal(result.createdCampaigns.length,0);
      await assert.rejects(resumeLaunchWait(actor,"launch",{revision:row.revision}),(error:any)=>error.status===409);
      await tickLaunch(actor,"launch");assert.equal(requests,0);
    });
    await t.test("history reports the pending step and only confirmed campaign IDs with a scoped Meta link",async()=>{
      fresh();row.status="NEEDS_REVIEW";row.steps[1].state="RUNNING";
      row.config={...config,savedTargeting:["private-targeting"],variationRevisions:{private:true}};
      const result=await launchHistory(actor,"category"), entry=result.items[0];
      assert.equal(entry.current?.kind,"VERIFY");assert.equal(entry.createdCampaigns[0].campaignId,"123");
      const url=new URL(entry.createdCampaigns[0].href!);assert.equal(url.hostname,"adsmanager.facebook.com");assert.equal(url.searchParams.get("act"),"1");
      assert(!JSON.stringify(result).includes("private-targeting"));assert(!JSON.stringify(result).includes("synthetic-launch-token"));
      row.steps[0].state="UNCERTAIN";
      assert.equal((await launchHistory(actor,"category")).items[0].createdCampaigns.length,0);
    });
  } finally {
    globalThis.fetch=originalFetch;
    if(originalKey===undefined) delete process.env.AI_MASTER_KEY;else process.env.AI_MASTER_KEY=originalKey;
    for(const reset of restore.reverse())reset();
  }
});
