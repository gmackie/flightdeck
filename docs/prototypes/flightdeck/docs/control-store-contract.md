# Control-plane prototype model contract

`new FlightdeckControlStore({storage, catalog, flightPlans})` creates a deterministic, browser-local simulation. There are no network calls, credentials or real provider qualification. Every returned snapshot has `simulated: true`.

## Interface

- `snapshot({projectId?,systemId?}={})`: deep-cloned `{simulated,time,resources,plans,recoveries,providers,runners,events,summary}`. Scope filters resources/plans/recoveries/events; provider qualification and runner records are workspace-level.
- `get(kind,id)`: one clone from `resources`, `plans`, `recoveries`, `providers`, `runners`; `null` if absent.
- `command(type,payload={})`: returns `{ok,reason,record?,kind?}`. Invalid actions return `ok:false` with an actionable reason, never silently succeed.
- `tick(seconds=1)`, `save()`, `reset()`.

## Record shapes

`resource`: `{id,name,kind,provider,providerId,systemId,projectId,environment,physicalId,owner,ownershipGeneration,stateSerial,desired,observed,status,observedAt,protected,planId,diff,dependencies,notes}`. `desired`/`observed` are simple key/value objects. `diff` is `[{field,desired,observed}]`. Status is `ready|drifted|unknown|blocked|applying`. `owner` is a display string; conflict is optional `conflict:{owner,reason}`.

`plan`: `{id,name,systemId,projectId,environment,providerId,releaseDigest,sourceRevision,stateSerial,currentStateSerial,providerRevision,policyRevision,status,createdAt,updatedAt,expiresAt,subjectDigest,artifactVerified,effects,reason,changes,clearance,operation}`. Changes: `[{resourceId,name,operation,field,before,after,reason,reversible}]`; operation is `create|update|replace|delete`. Clearance: `{status,subjectDigest,expiresAt,actor,consumedAt}`. Plan statuses `awaiting_clearance|approved|applying|unknown|succeeded|failed|stale|blocked|recovered`; effects `none|applied|unknown`. `operation` null or `{id,status,startedAt,progress,receipt,mode}`. Digests prefixed `sim:` are illustrative identifiers, not cryptographic proof.

`recovery`: `{id,name,planId,systemId,projectId,environment,status,strategy,baseline,candidate,currentEpoch,observedEpoch,compatible,reason,steps,progress,createdAt,completedAt,clearance}`. Status `needs_plan|awaiting_clearance|approved|running|recovered|blocked`; steps `[{id,name,status,detail}]`. Original failed plan is retained; recovery owns a separate result.

`provider`: `{id,name,version,mode,status,resourceTypes,capabilities,checks,lastChecked,reason}`. Mode `native|engine bridge|compiler|release owner|stack owner`; status `not_checked|blocked|checked`. Capabilities `[{name,status,note}]`, status `available|limited|missing`. Checks `[{id,name,status,detail}]`, status `pass|pending|fail`. Always present `simulated:true`, `qualification:'Prototype only'`. Passing preflight NEVER means production-qualified.

`runner`: `{id,name,provider,status,active,queued,oldestSeconds,concurrency,lastHeartbeat,region,reason}`. Status `healthy|degraded|paused`.

`event`: `{id,sequence,at,type,title,detail,tone,systemId,projectId,environment,recordId,recordKind}`. Tone `green|amber|red|blue|neutral`. Events are oldest-first and capped to 160.

`summary`: `{resources,drifted,unknown,blocked,plansAwaiting,activeOperations,recoveries,queueDepth,eventLagSeconds,authority:'Browser-local simulation'}`.

## Commands

All commands use `{id}` for a selected record. Resource/plan/recovery selectors are inferred from command prefix.

| Command | Payload | Effect |
| --- | --- | --- |
| `resource.observe` | `{id}` | Refresh observation; unknown becomes discovered drift/ready. |
| `resource.drift` | `{id}` | Inject out-of-band change and invalidate related clearance. |
| `resource.plan` | `{id}` | Create target-specific plan from this resource's current diff. |
| `plan.prepare` | `{id}` | Replan selected plan against current state; fresh subject, no inherited approval. |
| `plan.approve` | `{id}` | Grant exact current subject if artifact/ownership/state pass. |
| `plan.apply` | `{id}` | Consume exact clearance and start async simulation. |
| `plan.invalidate` | `{id}` | Inject state advancement; old clearance becomes stale. |
| `plan.artifact` | `{id,valid:boolean}` | Toggle simulated artifact integrity; invalidates grant. |
| `plan.readback` | `{id}` | Resolve uncertain outcome by simulated provider readback; no duplicate dispatch. |
| `plan.scenario` | `{id,mode:'normal'|'lost_response'|'partial_failure'}` | Set next-apply fault scenario, before execution only. |
| `recovery.plan` | `{id}` | Prepare separately authorized forward repair from retained effects. |
| `recovery.authorize` | `{id}` | Bind exact current epoch and baseline compatibility. |
| `recovery.execute` | `{id}` | Start repair with new operation and observed completion. |
| `recovery.incompatible` | `{id}` | Demonstrate data-compatibility hold. |
| `provider.preflight` | `{id}` | Start simulated permission/capability preflight. |
| `provider.qualify` | `{id}` | Alias of preflight; remains prototype-only. |
| `runtime.stall` | `{}` | Inject a stalled claim; independent work/event delivery continues. |
| `runtime.resume` | `{}` | Clear simulated stalled claim. |
| `reset` | `{}` | Restore this module's fixtures only. |

UI buttons should state when an action is simulated, show model failure reasons, and preserve selected scope. Root refreshes the module after `tick`; views must not advance the clock themselves.
