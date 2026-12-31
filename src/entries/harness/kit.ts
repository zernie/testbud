// 🔴 PUBLIC ENTRY POINT `testbud/harness/kit` — every export here is a promise to users. The default for a
// symbol is INTERNAL. It is exported only if (a) a NAMED external consumer uses it, or (b) it is
// a deliberate extension point listed in docs/contributing/api-stability.md (the adapter kit is the example). "Might
// be useful" is neither. Review point: the diff of `api-surface/testbud-harness-kit.api.md`, which
// `npm run api:check` fails on.
/**
 * `testbud/harness/kit` — the harness-adapter authoring kit.
 *
 * Everything you need to teach testbud a new harness, in one import: the five
 * port interfaces to implement, the `HarnessAdapter` bundle that groups them,
 * the conformance kit to validate yours, and the driver ports the test and
 * eval runners call. testbud ships a Claude Code adapter; building your own is welcome and
 * supported — see `docs/authoring-an-adapter.md`.
 *
 * EXPERIMENTAL, and HOW THE PORTS GROW. The entry may change in any release until an
 * adapter for a third agent ships on it (docs/experimental.md, "Experimental entries").
 * Within that, prefer growth an existing adapter survives: a new member of a
 * port, of what its methods return, or of `HarnessAdapter` is OPTIONAL, and an
 * adapter without it means "not declared", never a guess. What testbud hands an
 * adapter's method may gain members freely. A type marked `@beta`, and a member
 * named `experimental_…`, is the least settled part.
 *
 *   import {
 *     type HarnessAdapter, type HarnessDialect, type PluginLayout,
 *     type HarnessRuntime, type HookProtocol, type ModelMock,
 *     conformance,
 *   } from "testbud/harness/kit";
 *
 *   export const myHarnessAdapter = {
 *     name: "my-harness", …
 *   } satisfies HarnessAdapter; // not `: HarnessAdapter`, which widens `name`
 */
import {
  assertAdapterConformance,
  assertAdapterLoadsHooksWith,
  runAdapterConformance,
  type ConformanceKit,
} from "../../adapter-conformance.js";
import { seal } from "../../core/future.js";
import { diskView } from "../../host/disk-view.io.js";

export type {
  HarnessAdapter,
  // What `detect` returns and what `install` reads: an adapter implements both.
  DetectSignal,
  InstallReader,
  AdapterCapabilities,
  // The parts a HarnessAdapter is built from: the fields every adapter has,
  // the capability flags, and the ports each flag makes present.
  AdapterBase,
  HarnessTestCaps,
  TestingPorts,
  ShellHookPorts,
} from "../../core/adapter.js";
// What `init` installs for the harness (`HarnessAdapter.install`).
export type * from "../../core/harness-install.js";
export type { Download, ExactVersion } from "../../core/download.js";
// What the adapter's fields and ports produce and receive.
export type {
  HarnessVocabulary,
  VocabularyTerm,
  TermStatus,
  RetiredTerm,
} from "../../core/vocabulary.js";
export type {
  EventCapabilityTable,
  EventCapability,
  EventPayload,
  DenyShape,
  HookChannel,
} from "../../core/event-capability.js";
export type { InstructionBudget } from "../../core/instruction-weight.js";
export type {
  ExcludeSetting,
  OnDemandFileLimit,
} from "../../core/on-demand-limits.js";
export type {
  ModelAccess,
  RunDefaults,
  RunEffortDefault,
  RunHomeDefault,
  RunInterceptDefault,
  RunModelDefault,
  RunPluginDefault,
  RunSettingsDefault,
  RunStubsDefault,
  RunToolsDefault,
  RunAllowedToolsDefault,
  RunPermissionModeDefault,
  BuiltInToolNames,
  RunWorkspaceDefault,
  SkillFiringSignal,
  // What `liveDriver()` returns, for an adapter with executing audit tiers.
  CostReporting,
  HarnessLiveDriver,
} from "../../core/live-driver.js";
export type { VersionCheck } from "../../core/version-check.js";
export type {
  HookConditionSupport,
  HookConditionCall,
  HookConditionVerdict,
} from "../../core/hook-condition.js";
export type * from "../../core/hook-answer-effect.js";
export type { AgentRole, HarnessDialect } from "../../core/dialect.js";
export type {
  FrontmatterLeniency,
  FrontmatterLoadRules,
} from "../../core/frontmatter-read.js";
// `HarnessDialect.experimental_hookMatcherSubjects`: what each event's matcher selects.
export type * from "../../core/matcher-facts.js";
// `HarnessDialect.experimental_agentFiles`: which agents-directory files register.
export type * from "../../core/agent-file-rules.js";
// `HarnessDialect.experimental_mcpRunNames`: what a session calls a declared server.
export type { McpRunNames } from "../../core/mcp-run-names.js";
// `HarnessDialect.experimental_skillLoad`: which skills the model never hears of.
export type * from "../../core/skill-load-rules.js";
export type {
  PluginLayout,
  SkillDiscovery,
  SurfaceKind,
  HookFailureWiring,
  // `PluginLayout.manifestSurfaces` and `.lspServers`: what a manifest lists by path.
  ManifestSurfaces,
  ManifestSurfaceKey,
  ManifestSurfaceCombine,
  ManifestKeyBase,
  LspServerSources,
  // `PluginLayout.owns`: the paths that belong to one harness.
  OwnedPaths,
} from "../../core/layout.js";
// The entries `PluginLayout` lists its folders, settings, hook files, MCP files
// and manifests with.
export type {
  ConfigFile,
  FileFolder,
  FolderScope,
  HookFile,
  McpFile,
  SettingsFiles,
  SurfaceFolder,
  SurfaceFolders,
} from "../../core/layout-files.js";
// `PluginLayout.experimental_sources`: how a harness finds and reads its skills,
// agents and commands when they are not one markdown file per folder entry.
export type {
  AgentRecord,
  CommandRecord,
  DiscoverInput,
  FoundSurface,
  ParseInput,
  RepositoryInput,
  SkillRecord,
  SurfaceEntry,
  SurfaceHeader,
  SurfaceRecord,
  SurfaceRecords,
  SurfaceRepo,
  SurfaceSource,
  SurfaceSources,
} from "../../core/surface-source.js";
// `PluginLayout.experimental_load`: what a harness loads in one repository.
export type * from "../../core/load.js";
// `PluginLayout.experimental_enabledPlugins`: the plugins its settings switch on.
export type * from "../../core/enabled-plugins.js";
// `PluginLayout.experimental_hookSwitches`: what switches its hooks off.
export type * from "../../core/hook-switches.js";
// `HarnessDialect.mcpTool`: how the harness spells an MCP tool. Most harnesses
// join the server and the tool, which `joinedMcpNames` does both ways.
export {
  joinedMcpNames,
  type McpNamePlace,
  type McpToolNames,
  type McpToolRef,
} from "../../core/mcp-names.js";
// `PluginLayout.outputStyles` is on the port, so an adapter author must be able
// to name its type and the request its `reached` reads.
export type {
  OutputStyle,
  OutputStyleRules,
  StyleSelection,
} from "../../core/output-style.js";
// `HarnessAdapter.skillFence` is the port a harness implements to keep a
// skill's `access` promise; an author names its request and its answer.
export type {
  SkillFenceLowering,
  SkillFencePort,
  SkillFenceRequest,
  SkillFileOnDisk,
  AgentFileOnDisk,
  ForkReading,
} from "../../core/skill-fence.js";
export type { ForkOpenReason } from "../../core/trifecta-fix.js";
// `HarnessDialect.skillListing` is on the port too: an author implementing it
// names the rules and the one skill its `entry` reads.
export type {
  ListedSkill,
  ListingLimit,
  ListingOverflow,
  SkillListingBudget,
  SkillListingRules,
} from "../../core/skill-listing.js";
// The function a user chooses this harness with (`claudeCode(...)` is one), and
// what an adapter declares of its options to make it. What that function
// returns, `Harness`, is the root's: a test names it, an adapter need not.
export {
  harnessOf,
  type HarnessDefinition,
  type HarnessOptionReaders,
  type HarnessRun,
  type OfferedModes,
  type RunLevel,
  type SharedHarnessOptions,
} from "../../core/harness-value.js";
// The driver PORTS: what `harnessTestDriver()` returns (the free test tier)
// and what an eval driver supplies (the paid tiers). An adapter implements
// them, so their types live on this door.
export type {
  HarnessTestDriver,
  HarnessDriverContext,
  HarnessRunOptions,
  FileRead,
  HookSignals,
  ParsedRun,
  HarnessWorld,
  PreparedWorld,
  WorldWrite,
  ExtensionInstall,
} from "../../core/harness-driver.js";
export type {
  AgentRunArgs,
  AgentRunner,
  BuiltInEvalDriver,
  EvalDriver,
  ModelOutputParser,
  NotCaptured,
  ParsedModelRun,
  PlainParsedModelRun,
  ReportedModelRun,
  RunOut,
  ServedId,
  ServedModel,
  StartedWith,
} from "../../core/eval-driver.js";
// The derived readers. They are part of the port's surface, not helpers: an
// adapter author reads a layout through them, and they are what replaced the
// `surfaceDirs` / `intraRefDirs` FIELDS.
/**
 * The instruction-chain vocabulary `PluginLayout.instructionChain` speaks.
 *
 * Exported because the method is on the port: without these an adapter author
 * cannot write a return type, which makes the interface unimplementable from
 * outside this package.
 */
export type {
  ImportSource,
  InstructionChain,
  InstructionRedirect,
  InstructionRole,
  InstructionScope,
  LoadedInstruction,
  NamedImport,
  NotLoadedReason,
  PatternFrom,
  UnloadedInstruction,
} from "../../core/instruction-chain.js";
/**
 * Every {@link ConfigFile} of a layout carries the codec its text is written
 * in: one of `settingsCodecs`, or an author's own `SettingsCodec`.
 */
export {
  settingsCodecs,
  type SettingsCodec,
  type SettingsCodecs,
} from "../../core/settings-codec.js";
export type {
  ContainerImageDeclaration,
  HarnessRuntime,
  HomeFileSanitizer,
  KeptHomeFile,
  MockRoute,
  MockWiring,
  MockTrust,
  RequestCapture,
  RequestChannel,
  RunEnvPolicy,
  SanitizedHomeFile,
} from "../../core/runtime.js";
// What `HarnessRuntime.modelEgress` returns.
export type { ModelEgress } from "../../core/sandbox-route.js";
export type { HarnessImageRecipe } from "../../core/container.js";
export type {
  HookProtocol,
  InitHookCommand,
  InitHookKind,
  InitHookRow,
  InitRowFacts,
  LegacyHookPlugin,
  HookFailurePolicy,
} from "../../core/hook-protocol.js";
// `HookProtocol.mergeRegistrations`, made from the adapter's `registration`.
export { experimental_mergeAsRegistered } from "../../hook-install.js";
export type { ModelMock } from "../../core/model-mock.js";
export type { CanaryContext, HookCanaryTable } from "../../core/canary.js";
// What a driver's `startMock` returns: a mock whose harness output lacks the
// tool calls reports them here (`toolCalls`).
export type { HarnessMockHandle } from "../../core/harness-driver.js";
/**
 * The OpenAI Responses wire, for a mock model of a harness that speaks it: the
 * SSE stream that answers a request with a text message or a function call,
 * and the call results the agent sends back. Codex's mock is built on it.
 */
export {
  experimental_renderResponsesStream,
  experimental_responsesCallOutputs,
  type ResponsesOutput,
} from "../../core/responses-wire.js";

/**
 * A driver whose public `parse` keeps the plain-number spelling hands the
 * engine its `Reported` read here, as the built-in Codex driver does.
 */
export { experimental_withReportedRead } from "../../core/parsed-model-run.js";
/**
 * A runner that refuses a run for a reason every run shares (a setting its
 * harness cannot honour) throws this, so the eval stops and names it, as a
 * built-in runner's refusal does.
 */
export { experimental_setupFailure } from "../../core/start-failure.js";

// The layout helpers: `layouts.surfaceDirs`, `layouts.executableSourceDirs`
// and `layouts.claims`, the helper every shipped adapter's `claims` uses.
export {
  layoutHelpers as layouts,
  type LayoutHelpers,
} from "../../core/surface-discovery.js";
// The same for the function a user calls to choose the harness (`harnessOf`).
export { assertHarness } from "../../harness-value-conformance.js";
// The capability probes: each key of the adapter's `harnessTest` record proven
// on the real binary (declared present) or refused by the runner (declared
// absent). The runner is passed in: `runHarnessTest` from `testbud`.
export {
  experimental_runCapabilityProbe,
  type CapabilityKey,
  type CapabilityProbeResult,
  type CapabilityRunner,
  // What `conformance` is, and what each of its checks returns.
  type ConformanceKit,
  type ConformanceResult,
} from "../../adapter-conformance.js";

/**
 * The conformance kit: `conformance.assert` throws naming every port that does
 * not hold, `conformance.run` returns the same findings for you to print, and
 * `conformance.assertLoadsHooks` round-trips a real settings file through the
 * adapter's layout (file IO, so it is a separate opt-in check).
 *
 * Composed here: `assertLoadsHooks` reads the file back through the disk view.
 *
 * @public
 */
export const conformance: ConformanceKit = seal<ConformanceKit>({
  assert: assertAdapterConformance,
  run: runAdapterConformance,
  assertLoadsHooks: (adapter) => {
    assertAdapterLoadsHooksWith(adapter, diskView);
  },
});
// The registry the CLI selects from (`ADAPTERS`, `resolveHarnessSelection`, …) is
// the CLI's composition root, not an authoring tool: an adapter is a value you pass
// (`harnessOf(adapter)`), so it is not exported.
