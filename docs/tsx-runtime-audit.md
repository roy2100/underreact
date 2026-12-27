# underreact TSX Runtime 全面审计报告

| 项目 | 记录 |
|---|---|
| 审计基线 | `underreact@0.3.2` · Git `dc99ea1` |
| 范围 | `src/` 全部模块、automatic JSX 编译输出、构建配置、JSX 检查器、核心测试、`x/ui/` 中与生命周期相关的扩展 |
| 方法 | 静态源码分析、TypeScript 与 Vite/Oxc 编译实验、Bun 独立复现、Playwright Chromium 真实 DOM 验证 |
| 状态 | 发现项及建议，尚未修复。独立复现为审计期间的临时实验，未加入回归套件 |

所有路径均相对于仓库根目录，行号对应上述基线。后续代码变化后，可用 `git show dc99ea1:src/signal.ts | cat -n` 等命令查看原实现。

## 执行摘要

建议保留显式 Signal、Context 和直接 DOM 绑定。优先处理三个风险集中的环节：响应式图的异常恢复、初始化期间的重入、动态 DOM 的节点所有权。

共记录 **9 项 P1、10 项 P2**，本次未发现足以判定为 P0 的普遍性故障。另有两个值得优先投入的性能问题：未订阅 computed 在共享依赖图上可能出现指数级校验，仅使用 signal 的构建也会保留默认 Router。

| 验证项 | 审计时结果 |
|---|---|
| `pnpm test` | 9 个测试文件，68 个测试全部通过 |
| `pnpm run typecheck` | 核心、示例、站点通过 |
| `pnpm run check:jsx` | 通过 |
| `pnpm run test:e2e` | Chromium E2E 通过，0 console errors |
| 独立边界实验 | 复现现有测试未覆盖的错误，见下文 |

### 阅读导航

1. [架构概览](#architecture)
2. [Bug 与风险清单](#risks) · [P1](#p1) · [P2](#p2) · [其他审计维度](#semantics)
3. [性能优化建议](#performance)
4. [API 缺失与类型补全清单](#api)
5. [下一步建议与回归测试](#next)

<a id="architecture"></a>

## 1. 架构概览

underreact 使用 TypeScript automatic JSX runtime，`jsx()` 生成轻量元素描述对象，由 `materializeChild()` 递归创建真实 DOM，无需持续维护 VDOM 树或引入自定义模板编译器。响应式核心采用基于版本号的 Push-Pull 依赖图，通过 `clean / check / dirty` 三态、惰性 computed 和同步 effect 队列完成更新。组件默认只执行一次，动态属性、文本和条件分支分别建立细粒度订阅，显式 Context 树管理资源所有权。当前支持 keyed list、ErrorBoundary、Router、异步 Resource 和独立 UI 扩展，范围限定为客户端渲染。

| 模块 | 文件与入口 | 实现 |
|---|---|---|
| JSX 转换 | `tsconfig.json:12-13`、`package.json:6-15`、`src/jsx-runtime.ts:13-29` | automatic runtime、元素描述对象、子路径导出 |
| 响应式 | `src/signal.ts:131-458` | SignalNode、ComputedNode、EffectNode、同步调度 |
| 生命周期 | `src/context.ts:45-333` | ContextImpl、AbortController、watch、resource |
| DOM | `src/dom.ts:343-571` | materializeChild、materializeReactive、mount |
| 列表 | `src/for.ts:62-209` | For、Map、行级 Signal、双注释锚点 |
| 异常边界 | `src/error-boundary.ts:21-117` | ErrorBoundary、子 Context 隔离、fallback、reset |
| 路由 | `src/router.ts:97-196` | createRouter、pathname 订阅、默认实例 |
| Portal | `x/ui/portal.ts:87-151` | bindPortal、独立 mount root、watch 管理 |
| JSX 检查 | `scripts/check-underreact.ts:38-121` | checkSource、TypeScript AST 静态检查 |

<a id="risks"></a>

## 2. Bug 与风险清单

- **P0**：基础路径大面积不可用、不可恢复的数据破坏。
- **P1**：状态错误、响应性丢失、构建失败、资源泄漏、异常隔离失效。
- **P2**：特定边界错误、行为不一致、类型契约缺陷或可规避的兼容性问题。

“实测”指独立运行复现；“静态”指通过实现路径确认；“待验证”指还需要用指定环境或用例核实。下文代码为最小场景片段，省略常规导入、容器创建和测试 teardown。测试中用到的内部字段仅供白盒检查。

<a id="p1"></a>

### 2.1 P1 — 优先修复

| 编号 | 级别 | 位置（文件:行号） | 问题描述 | 复现或触发场景 | 建议修复方案 |
|---|---|---|---|---|---|
| B01 | P1 | `src/signal.ts:70-78,242-269,349-369` · hasSourceChanged、refresh、runIfNeeded | 多层 computed 抛错后可能停止通知 | 实测。a → b → c → watch，b 抛错，后续合法输入无法触发 watcher | 修复异常路径状态转换，使下一次失效通知能穿透整条依赖链 |
| B02 | P1 | `src/signal.ts:198-203,218-239,255-269` · ComputedNode.get | 循环被记录进依赖图，导致栈溢出或订阅泄漏 | 实测。自引用首次报循环错误，第二次读取栈溢出 | 阻止记录递归回边，校验阶段也加入循环检测 |
| B03 | P1 | `src/signal.ts:372-410` · EffectNode.run | 首次执行期间写入刚读取的依赖会丢失更新 | 实测。immediate watcher 将 0 改为 1，仅收到 [0] | 首次订阅提交时检查读取版本，必要时重新入队 |
| B04 | P1 | `src/context.ts:174-222` · ContextImpl.watch | immediate callback 抛错后已注册的 cleanup 丢失 | 实测。注册 onCleanup 后抛错，再 dispose，清理次数为 0 | 初始化失败时立即回滚本轮 cleanup |
| B05 | P1 | `src/dom.ts:359-367,403-405,513-535,557-560` · materializeChild | Fragment 或数组初始化期间的 ref 写入可产生残留节点 | Chromium 实测。后一个 ref 隐藏前一个节点，旧节点仍被插入，恢复后重复 | 使用可实时更新的临时容器或 live range，避免提交过期节点数组 |
| B06 | P1 | `src/for.ts:87-91,102-134,158-183` · For | 重复 key 造成 DOM 残留、行级清理延迟和状态串位 | Chromium 实测。[1,1] → [] 仍残留一个元素、只清理一行 | prepare 前检测重复 key，拒绝整次更新，保留原状态 |
| B07 | P1 | `src/index.ts:1-39`、`src/jsx-runtime.ts:13-29` · JSX 导出 | 缺少 automatic JSX 特定语法所需的 createElement | TS/Oxc 实测。spread 后写 key 会编译为调用 createElement | 补充兼容入口，覆盖可变参数 children 和 key 顺序 |
| B08 | P1 | `x/ui/portal.ts:103-124` · bindPortal | 挂载失败后遗留全局滚动锁、Escape handler 和宿主节点 | Chromium 实测。子组件抛错，卸载后 body 仍为 overflow:hidden | 获取资源后立即建立幂等回滚，失败时主动执行 |
| B09 | P1 | `src/error-boundary.ts:52-104` · ErrorBoundary | 更新期内层 fallback 抛错无法向外层传播 | Chromium 实测。内层动态 child 抛错，fallback 再抛错，外层未接管，内容变空 | boundary 自身 effect 向父级转发错误，释放失败的 fallback Context |

#### B01 · 多层 computed 异常恢复失效

```ts
const ctx = createRootContext();
const a = signal(0);
const b = computed(() => {
  if (a.get() === 1) throw new Error("boom");
  return a.get();
});
const c = computed(() => b.get() * 2);
const seen: number[] = [];

ctx.watch(c, v => seen.push(v), { immediate: true });
try {
  a.set(1);
} catch {}
a.set(2);
a.set(3);
```

预期 `seen` 为 `[0, 4, 6]`，实测为 `[0]`。手动执行 `c.get()` 得到 6，之后 `a.set(4)` 才再次通知，最终为 `[0, 8]`。

根因见 `src/signal.ts:246-247` 的 `ComputedNode.notify()`：

```ts
if (this.state === "check" && nextState === "check") {
  return;
}
```

1. b 进入 dirty，c 和 watcher 进入 check。
2. watcher 校验 c，c 校验 b。
3. b 抛错，c 的 refresh 提前退出，保持 check。
4. watcher 在 catch 中重置为 clean。
5. 下一次 b 失效时，c 再次收到 check，直接返回。watcher 收不到通知。

在 c 的计算函数内部使用 try/catch 也可能无效，依赖校验阶段的异常会在 c 的计算函数运行之前逃逸。现有 `tests/audit-regressions.test.tsx:68-84` 只覆盖单层 computed 异常恢复。

建议把失败状态纳入版本传播模型，确保校验异常不会把中间节点留在无法继续传播通知的状态。保留普通异常继续通知其他独立 effect 的能力。

#### B02 · 循环依赖检测污染依赖图

`src/signal.ts:198-203` 的 `ComputedNode.get()` 无论 refresh 是否成功都会追踪当前节点：

```ts
try {
  this.refresh();
} finally {
  trackSource(this);
}
```

该逻辑能保留普通计算异常后的订阅，但循环检测异常也进入相同路径。

```ts
const x: ReadonlySignal<number> = computed(() => x.get());
// Call separately and catch each error.
x.get(); // cyclic computed dependency detected
x.get(); // Maximum call stack size exceeded
```

动态自引用也能触发：

```ts
const enabled = signal(false);
const x: ReadonlySignal<number> = computed(
  () => enabled.get() ? x.get() : 1,
);
const ctx = createRootContext();
ctx.watch(x, () => {});
try {
  enabled.set(true);
} catch {}
ctx.dispose();
```

实测销毁后 `x.sources.has(x) === true`、`x.observers.size === 1`、`enabled.observers.size === 1`。只要 enabled 仍被外部持有，错误节点就可能持续存活。

建议拒绝直接和间接循环回边，保留普通计算异常所需的订阅。单独删除 finally 会破坏已有异常恢复机制。

#### B03、B04 · watch 初始化的订阅提交和失败回滚

`src/signal.ts:387-409` 在 fn 返回之后才将新依赖注册到 source。

```ts
const count = signal(0);
const seen: number[] = [];
ctx.watch(count, value => {
  seen.push(value);
  if (value === 0) count.set(1);
}, { immediate: true });
```

实测 `count.peek() === 1`，但 `seen` 只有 `[0]`。`tests/audit-regressions.test.tsx:113-127` 验证了普通更新时的重入写入，未覆盖首次执行。

另一个问题来自 `src/context.ts:198-222`：

```ts
let cleaned = 0;
try {
  ctx.watch(count, (_, onCleanup) => {
    onCleanup(() => { cleaned++; });
    throw new Error("initialization failed");
  }, { immediate: true });
} catch {}
ctx.dispose();
// cleaned === 0
```

effect 抛出时尚未执行 this.defer，内部 effect 已释放，用户注册的清理却没有执行。若实际资源是 timer 或全局 listener，就可能持续存活。建议明确依赖收集、订阅提交、用户回调和失败回滚四个阶段。

#### B05 · Fragment 初始化时提交了过期的节点快照

```tsx
const hidden = signal(false);
mount(container, (
  <>
    {() => hidden.get() ? null : "old"}
    <i ref={() => hidden.set(true)} />
  </>
));
```

Chromium 初始 DOM 为 `old<!----><i></i>`，执行 `hidden.set(false)` 后变为 `oldold<!----><i></i>`。反向从空分支切换到新元素也可丢失新节点。

普通元素在 `src/dom.ts:425-430` 逐个追加子节点，Fragment 经 `src/dom.ts:403-405` 进入数组分支，先收集完整 Node 数组。此时 anchor 尚无 parent，ref 引发的更新无法修正此前保存的快照。`tests/audit-regressions.test.tsx:287-305` 只覆盖外层为 div 的情况。

建议统一普通元素、Fragment、根数组、For 行及 ErrorBoundary 的初始提交模型，使用同一种内部节点范围表示。

#### B06 · 重复 key 使 Map 丢失行记录

`src/for.ts:87-91` 创建 nextKeySet 却未检查重复。准备新行时只在已提交的 entries 中查找，两个新行可以同时使用相同 key。到 `src/for.ts:158-162` 提交时，后者覆盖前者。删除该 key 时只有最后一个条目能被找到。

Chromium 中以 `signal([1, 1])` 初始化，每行注册一次 itemCtx.defer，再执行 `rows.set([])`，清理计数为 1，仍有一个 span。应在分配行 Context 前验证 key，报错包含重复 key 和两个位置。现有 `tests/audit-regressions.test.tsx:242-269` 主要检查创建行中途抛错的回滚。

#### B07 · automatic runtime 的 createElement 回退路径

TypeScript 5.9 和 Vite/Oxc 在开发、生产模式下对下列两种写法选择不同转换。两个写法均能通过当前类型检查。

```tsx
<For {...props} key={getKey}>{renderRow}</For>
```

```ts
import { createElement as _createElement } from "underreact";
_createElement(For, { ...props, key: getKey }, renderRow);
```

`src/index.ts:1-39` 未导出该函数。调换顺序：

```tsx
<For key={getKey} {...props}>{renderRow}</For>
```

```ts
_jsx(For, { ...props, children: renderRow }, getKey);
```

如果 spread 自带 key，`src/jsx-runtime.ts:18-20` 会用第三个参数覆盖它。应明确优先级并验证真实输出。建议增加小型兼容函数，支持可变参数 children，处理开发构建携带的 __self 和 __source 元数据。For 直接使用名为 key 的业务 prop，必须保留其可用性。

#### B08 · Portal 初始化失败后污染全局状态

`x/ui/portal.ts:103-124` 先锁滚动、压入 Escape 栈、插入 host，再 mount，最后才注册 onCleanup。若 mount 抛错，独立 root 的回滚不会释放此前获取的外部资源。

```tsx
const unmount = mount(container, (
  <ErrorBoundary fallback={() => "caught"}>
    <Portal open lockScroll onEscape={() => console.log("leaked")}>
      {() => { throw new Error("bad"); }}
    </Portal>
  </ErrorBoundary>
));
unmount();
```

实测 body.style.overflow 仍为 hidden，仍有一个 `[data-underreact-portal]`，派发 Escape 仍调用 handler。Dialog 默认启用锁滚动，见 `x/ui/dialog.ts:31-40,76-81`。建议建立幂等释放函数，失败时主动释放已取得的资源，同时覆盖首次打开和后续重新打开。仅提前注册 onCleanup 还需考虑 B04。

#### B09 · 嵌套 ErrorBoundary 在更新期失去兜底

```tsx
const broken = signal(false);
mount(container, (
  <ErrorBoundary fallback={() => "outer"}>
    <ErrorBoundary fallback={() => { throw new Error("fb"); }}>
      {() => {
        if (broken.get()) throw new Error("inner");
        return "ok";
      }}
    </ErrorBoundary>
  </ErrorBoundary>
));
broken.set(true);
```

实测 setter 抛出 fb，容器只剩两个边界注释。`src/error-boundary.ts:52-104` 的 effect 自身未提供 onError，更新期 fallback 失败无法进入父级边界。现有 `tests/audit-regressions.test.tsx:164-200` 覆盖单边界更新失败和 reset。建议对 fallback 失败做局部回滚并向父级转发，避免内层捕获自身错误。

<a id="p2"></a>

### 2.2 P2 — 边界行为与兼容性问题

| 编号 | 级别 | 位置（文件:行号） | 问题描述 | 复现或触发场景 | 建议修复方案 |
|---|---|---|---|---|---|
| B10 | P2 | `src/dom.ts:432-441` · materializeElement | 动态 options 完成后 select 不重新同步 value | Chromium 实测。value 为 a，空列表异步变为 a、b、c，最终选中 c | options 提交后协调受控 select 值 |
| B11 | P2 | `src/for.ts:93-95`、`src/error-boundary.ts:58-60` · For、ErrorBoundary | foreignObject 下动态新增节点使用错误命名空间 | Chromium 实测 For 初始 div 为 XHTML，新增 div 为 SVG。边界同类路径为静态分析 | 保留子命名空间语义，避免仅根据父元素 namespace 判断 |
| B12 | P2 | `src/dom.ts:175-180,425-430` · applyProp、materializeElement | innerHTML 与 children 混用导致锚点丢失、后台订阅继续执行 | Chromium 实测。更新 innerHTML 后动态子节点消失，getter 仍运行 | 在类型和运行时限制互斥，或显式 dispose 子树 |
| B13 | P2 | `src/dom.ts:538-554` · mount | 根级 thunk 被当成组件执行一次 | Chromium 实测。`mount(el, () => count.get())` 更新后仍显示初值，类型检查通过 | 明确根函数语义，增加显式 reactive root 包装或收窄类型 |
| B14 | P2 | `src/context.ts:174-195` · flushCleanups、invoke | cleanup 读取 signal 意外订阅，cleanup 销毁 ctx 后仍调用下一轮 callback | 实测。无关 signal 增加 observer，已 abort 的 Context 收到新回调 | cleanup 使用 untrack，清理后重新检查 disposed |
| B15 | P2 | `src/context.ts:198-216,108-124` · watch、_flushMounts | watcher 更新期异常逃逸，onMount 异常只写 console | 实测 watcher 抛错传给 setter，边界原内容保留。onMount 为静态分析 | 明确边界契约，统一决定同步生命周期错误的转发策略 |
| B16 | P2 | `src/signal.ts:34,89-97` · flushPendingEffects | 固定 100 轮限制会误判长无环依赖链 | 实测。103 个 signal 通过 watch 串联，正常更新被判定无限循环，末端仍为 0 | 限制单 effect 重复执行次数，并提供依赖诊断 |
| B17 | P2 | `x/ui/portal.ts:135-142`、`x/ui/dialog.ts:43-51` · Portal、Dialog | 零参数 reactive children 被当成 render function 一次性执行 | Chromium 实测 Portal 中的 `() => count.get()` 不更新，Dialog 同类代码为静态分析 | 分离 reactive children 与显式 render prop |
| B18 | P2 | `x/ui/dialog.ts:115-131` · createConfirm | 同步响应 confirm 时 Promise 可能一直 pending | 实测。watch current 后立即 resolve，resolver 尚未赋值 | 先建立 resolver，再发布 current，resolve 也要考虑重入 |
| B19 | P2 | `src/dom.ts:156-168,252-293` · bindProps | class/className 同时存在时，静态覆盖可被旧动态绑定反向覆盖 | Chromium 实测。`class={sig} className="over"` 更新 sig 后覆盖 over | 绑定前规范化同一 DOM 属性，只保留最终有效绑定 |

#### B10 · 受控 select 的初始化修复还不完整

现有 `tests/audit-regressions.test.tsx:353-370` 覆盖静态 option 初始赋值。动态列表场景如下：

```tsx
const selected = signal("a");
const options = signal<string[]>([]);
mount(container, (
  <select value={selected}>
    <For each={options} key={x => x}>
      {x => <option value={x}>{x}</option>}
    </For>
  </select>
));
options.set(["a", "b", "c"]);
```

| 初始 selected | Chromium 实测 select.value |
|---|---|
| a | c |
| b | c |
| c | c |

`src/for.ts:164-180` 逆序插入，浏览器自动选择首个可用 option。select 的 value effect 没有依赖 options，无法自动校正。推荐轻量的 DOM 提交后同步机制，避免为每个 select 常驻 MutationObserver。

<a id="semantics"></a>

### 2.3 其他重点维度

#### Props、getter 与 spread

`src/jsx-runtime.ts:13-26` 的 jsx 工厂执行 `const normalizedProps = props ? { ...props } : {}`。普通 JavaScript getter 会立即求值。标准 JSX 编译器生成的展开也可能在此之前已经读取 getter。

```tsx
const props = {
  get title() {
    return String(count.get());
  },
};
<div {...props} />
```

可靠写法是传入字符串 signal，或使用 `<div title={() => String(count.get())} />`。`src/dom.ts:252-293` 的 bindProps 识别 signal 和函数，`src/dom.ts:407-411` 在 untrack 下执行组件。解构 `const title = props.title` 时，若取出的是 signal 或 thunk，本身仍可响应。提前调用 read 得到的普通值则是快照。

这是显式响应式模型的能力边界。若增加保留 getter 的工具，需要同时考虑编译器输出，单独修改 jsx 无法恢复已被对象展开求值的 getter。对于普通同名字段，JS 对象构造已决定最终值；key 见 B07，映射到同一 DOM 属性的不同名字见 B19。

#### 条件表达式与追踪

`src/dom.ts:370-375,450-535` 将动态子节点绑定到 effect，切换时先销毁旧 Context，再创建新分支。

```tsx
{() => visible.get() && <Panel />}
{() => visible.get() ? <A /> : <B />}
```

直接写 `{visible.get() && <Panel />}` 会在构造 JSX 对象时求值。标准编译器不会自动补上 thunk。`scripts/check-underreact.ts:38-121` 的 checkSource 已覆盖直接零参数 .get()、部分 IIFE 和 spread，但存在静态分析盲区：

```tsx
const active = visible.get();
return <div>{active && <Panel />}</div>;
```

```tsx
<div>{read(visible)}</div>
```

后续检查器应区分普通函数、事件、ref、同步 render prop、真正由 runtime 执行的 reactive thunk。零参数函数不必然具有追踪上下文，见 B17。

#### Cleanup 与所有权

`src/context.ts:55-87,131-157,159-223,225-331`、`src/signal.ts:442-458` 有以下值得保留的行为：

- Context dispose 幂等，子 Context 按创建顺序逆序销毁，defer 使用 LIFO。
- 已销毁 Context 上的 defer 立即执行；在已销毁 Context 上创建 watch 会提前返回。
- watch 用 token 处理晚到的 onCleanup。
- resource 使用 request ID、AbortSignal 和 disposed 检查，避免过期异步结果覆盖新结果。
- 内部 effect 未从根入口导出，降低脱离生命周期创建订阅的风险。
- 普通资源清理由 `tests/integration.test.tsx:5-94` 覆盖，watch 行为见 `tests/context.test.ts:79-126`。

嵌套 watch 仍易误用：

```ts
ctx.watch(source, () => {
  ctx.watch(other, callback);
});
```

每次变化都会增加一个归属于同一 ctx 的 watcher，直到最终卸载才释放。当前可显式建立每轮作用域：

```ts
ctx.watch(source, (_, onCleanup) => {
  const scope = ctx.derive();
  onCleanup(() => scope.dispose());
  scope.watch(other, callback);
});
```

可将这个模式提炼为每轮 watch scope。异步回调中应继续使用归属明确的 Context。单独创建的 createRootContext 由创建方负责 dispose。

**待验证**：ContextImpl.dispose 没有清空未执行的 mountCallbacks 或 errorHandler。如果外部长期持有已销毁的 Context，闭包也可能被保留。建议对挂载前失败、反复 reset、保留已释放 Context 三种场景做 heap snapshot。

#### DOM 属性、事件与命名空间

| 能力 | 行为与限制 | 证据 |
|---|---|---|
| 冒泡、停止传播、重定向 | 浏览器原生 addEventListener，没有框架事件委托层 | `src/dom.ts:262-269` · bindProps |
| focus、blur、scroll | 直接绑定，无委托限制 | `src/dom.ts:262-269` · bindProps |
| 自定义事件 | 事件名强制小写，不能保留大小写。on: 前缀的冒号也会被保留 | `src/dom.ts:263` · bindProps |
| 动态事件处理器 | 没有 signal handler 更新协议 | `src/dom.ts:262-279` · bindProps |
| class | 支持字符串、空值、false，HTML 写 className，SVG 写 attribute | `src/dom.ts:156-168` · applyProp |
| style 对象与字符串切换 | 清除旧属性，先处理旧 shorthand 再写 longhand | `src/dom.ts:92-146` · applyStyle |
| CSS 变量 | 使用 setProperty/removeProperty | `src/dom.ts:84-89,134-135` · clearStyleProp、applyStyle |
| checked、value | 使用 DOM property，跳过冗余写入 | `src/dom.ts:183-204` · applyProp |
| disabled 等布尔属性 | 按真值设置或删除属性，存在同名 property 时同步赋值 | `src/dom.ts:206-218` · applyProp |
| ARIA 与枚举布尔属性 | 序列化为字符串 true 或 false | `src/dom.ts:222-228` · applyProp |
| 普通属性 | null、undefined 和 false 删除属性，true 写入空字符串 | `src/dom.ts:230-240` · applyProp |
| SVG | 支持普通 SVG 和初始 foreignObject，更新期见 B11 | `src/dom.ts:418-429` · materializeElement |
| MathML | 没有独立命名空间支持 | `src/dom.ts:13,418-421` · materializeElement |
| ref | 支持单 callback，不支持数组和返回 cleanup | `src/dom.ts:256-260,443-445` · bindProps、materializeElement |
| textContent | 没有专门 property 路径，绕过类型后会落入 attribute 分支 | `src/dom.ts:220-240` · applyProp |
| 文本节点 | 原始文本到原始文本复用 Text.data；数组逐项创建，无通用相邻文本合并 | `src/dom.ts:355-367,477-489` · materializeChild、materializeReactive |

**待验证**：style 对象经两轮 Object.entries 枚举，已实测 getter 被读取两次，复杂 getter 的业务开销尚未测量。移动带焦点的 keyed row 可能影响 focus、selection 和自定义元素生命周期，需 Chromium、WebKit 专项测试。

#### SSR 与 Hydration

当前版本不适用。`README.md:103` 明确限定客户端应用。`src/dom.ts:418-421,538-570` 直接创建并追加真实 DOM，没有 SSR renderer、hydration key、节点认领或 mismatch recovery。建议暂时保持这一范围。

<a id="performance"></a>

## 3. 性能优化建议

以下收益仅在明确列出实验数字处有实测依据，其余属于预期，需要基准验证。

| 优先级 | 位置 | 当前瓶颈 | 优化方案 | 预期收益 | 复杂度 |
|---|---|---|---|---|---|
| 高 | `src/signal.ts:70-78,255-269` · hasSourceChanged、refresh | 未订阅 computed 重复递归校验，最坏指数级 | 全局写入版本和每节点验证版本 | 降低深层共享依赖图的重复校验 | 中 |
| 高 | `src/router.ts:192-196` · defaultRouter | 默认实例顶层初始化阻碍 tree-shaking | 惰性初始化或独立子入口 | 缩小仅使用 signal 的 bundle | 低至中 |
| 高 | `src/for.ts:37-53,164-181` · collectEntryNodes | 稳定行也扫描所有真实节点 | 用 endAnchor.nextSibling 快速跳过 | 降低大列表普通数据更新成本 | 低 |
| 高 | `src/signal.ts:156,250,272,376` · set、notify、recompute、run | 通知或重算复制 Set/Array | 版本标记、复用依赖容器、减少通知快照 | 降低高频更新 GC 压力 | 中 |
| 中 | `src/dom.ts:115-145` · applyStyle | 双重枚举、分配新 Set、重复写入 | 提取一次 entries，复用状态，按值比较 | 减少样式更新分配和 DOM 写入 | 低 |
| 中 | `src/dom.ts:243-296` · bindProps | 静态节点也创建 onError 闭包及 entries 数组 | 动态绑定时延迟创建，优化遍历 | 降低首屏创建成本 | 低 |
| 中 | `src/jsx-runtime.ts:18-26` · jsx | 每个 JSX 节点额外复制 props | 无 key 时考虑复用已构造 props，明确不可变契约 | 减少对象分配 | 低 |
| 中 | `src/context.ts:45-53` · ContextImpl | 每个 Context 创建 AbortController、Set 和多个数组 | 按需初始化，保留 dispose 语义 | 大量小组件和列表行节省内存 | 中 |
| 中 | `src/dom.ts:491-505` · materializeReactive | 动态非文本结果整体重建 | 稳定分支控制流及身份复用 | 降低重挂载和焦点丢失 | 中 |
| 低 | `src/for.ts:164-181` · For | 复杂重排可能发生大量移动 | 前后缀匹配，必要时引入最长递增子序列（LIS） | 减少重排 DOM 写入 | 高 |
| 低 | `src/dom.ts:418-430` · materializeElement | 静态结构逐节点创建 | 可选静态模板提升与 cloneNode | 提升特定重复结构挂载性能 | 高 |

### 3.1 未订阅 computed 的指数级校验

`ComputedNode.refresh()` 的快速路径仅适用于受观察且 clean 的节点。未订阅的 computed 即使没有任何数据变化，也要调用 hasSourceChanged 递归刷新所有上游依赖。

```text
        source
        /    \
       L1    R1
        \    /
          D1
        /    \
       L2    R2
        \    /
          D2
          ...
```

在底层 signal.refresh 上记录调用次数，首次读取完成后清零，期间不做任何写入，再次读取最后一层：

| 钻石层数 | computed 节点数量 | 底层 signal 的 refresh 次数 |
|---:|---:|---:|
| 8 | 24 | 256 |
| 12 | 36 | 4,096 |
| 16 | 48 | 65,536 |

复现用 JavaScript 片段，直接访问了审计基线的内部方法：

```js
for (const depth of [8, 12, 16]) {
  const source = signal(0);
  let hits = 0;
  const refresh = source.refresh.bind(source);
  source.refresh = () => { hits++; refresh(); };
  let node = source;
  for (let i = 0; i < depth; i++) {
    const prev = node;
    const left = computed(() => prev.get());
    const right = computed(() => prev.get());
    node = computed(() => left.get() + right.get());
  }
  node.get();
  hits = 0;
  node.get();
  console.log(depth, hits);
}
```

重复工作发生在依赖校验阶段，用户的 computed 函数不一定重新运行。`tests/signal.test.ts:66-102` 主要验证已订阅钻石图的计算函数调用次数，无法发现此问题。

建议增加全局 mutation epoch。有效 signal 写入时递增全局版本，每个 computed 记录最近一次成功验证的版本。同一版本重复读取可直接返回，共享依赖在一次校验中只检查一次，未订阅 computed 仍可脱离上游观察者集合。需要联合处理计算失败、动态依赖切换、重入写入及 batch 内读取，防止缓存错误结果。

### 3.2 仅使用 signal 的构建也保留 Router

`src/router.ts:192-196` 在模块顶层执行 `const defaultRouter = createRouter({ mode: "hash" })`。createRouter 会读取浏览器路径、创建 signal 和 computed，并产生一组函数。公共入口 `src/index.ts:27-38` 重新导出了路由对象。

使用当前项目 Vite 进行两次内存构建，配置为 ES module、lib 模式、minify 关闭、write 关闭。入口只导入 signal 并导出 `const x = signal(1)`。

| 入口 | 构建结果 | Router 是否保留 |
|---|---:|---|
| `import { signal } from "underreact"` | 8,789 bytes | 是 |
| `import { signal } from "./src/signal"`（内部对照） | 1,565 bytes | 否 |

差值 **7,224 bytes**，根入口约为对照的 **5.6 倍**。数字针对未压缩的单一 signal 场景，不能直接与 README 标注的完整核心 gzip 体积比较。差值包含两条入口保留的全部代码，不能全部归因到 Router 函数体。

建议按需初始化默认 Router，或增加 `underreact/signal` 等轻量公共子入口。先验证默认实例创建时机对 currentRoute 的影响，再评估纯调用标记。避免未经验证直接声明整个包 sideEffects 为 false。增加 bundle size regression test。

### 3.3 For 优先跳过稳定行

`src/for.ts:164-180` 每行都调用 collectEntryNodes。即使 key 顺序完全没有变化，仍需遍历从 startAnchor 到 endAnchor 的节点，并分配数组。

建议在更新 item signal 后、收集节点前加入快速路径：

```ts
if (
  parent !== null &&
  entry.startAnchor.parentNode === parent &&
  entry.endAnchor.parentNode === parent &&
  entry.endAnchor.nextSibling === cursor
) {
  cursor = entry.startAnchor;
  continue;
}
```

前提是 range 完整，新建行仍需正常插入。先测稳定列表、单行更新、头尾增删、逆序和随机重排。LIS 主要减少大幅重排的移动次数，对稳定列表反复扫描的问题帮助有限。

### 3.4 调度与内存策略

`src/signal.ts:80-129` 通过 batchDepth 延迟 effect 刷新，最外层 batch 结束后同步 flush。当前没有统一的微任务队列。普通钻石依赖、同步 batch、动态依赖切换分别见 `tests/signal.test.ts:66-102,129-146,169-189`。

建议保留同步默认行为。全局改为微任务调度会改变 setter 返回时 DOM 是否已更新、ErrorBoundary 传播时机和 onMount 顺序。需要吞吐量的场景可评估显式 scheduler；针对受控 select 等场景可增加轻量 DOM 提交后任务队列。布局测量和 DOM 写入宜分阶段，并通过浏览器性能轨迹验证是否减少强制同步布局。

当前 Set 和 Map 的强引用用于可枚举依赖关系，`src/signal.ts:218-239,420-431` 已有移除逻辑。直接替换为 WeakMap 或 WeakRef 无法解决所有权问题。优先修复 B02 的循环回边、B04 的失败清理和 B06 的行记录丢失，然后测量 observer 集合在扩容、动态切换和销毁后的保留情况。静态模板提升和事件委托也应先以真实应用 benchmark 评估。

<a id="api"></a>

## 4. API 缺失与类型补全清单

### 4.1 已有能力与 SolidJS 概念映射

以 `src/index.ts:1-39` 的公共入口、`src/context.ts:18-33` 的 Context 接口、`src/signal.ts:54-62,434-458` 的原语及 `x/ui/portal.ts:87-151` 为依据。映射表示用途接近，不保证执行时序、签名或行为完全相同。

| SolidJS 概念 | underreact 当前能力 | 评价 |
|---|---|---|
| createSignal | signal() | 已覆盖 |
| createMemo | computed() | 基础覆盖，需修复异常与校验问题 |
| batch | batch() | 已覆盖 |
| createEffect | 内部 effect()、公共 ctx.watch() | 部分覆盖 |
| createRenderEffect | DOM 内部 effect | 内部支持 |
| createComputed | 无公共 eager computation | 缺失 |
| untrack | src/signal.ts:54-62 | 已实现，未公开 |
| on | ctx.watch(source, callback) | 大部分覆盖 |
| createRoot | createRootContext() | 显式替代方案 |
| getOwner | 组件参数 ctx | 显式替代方案 |
| runWithOwner | 直接传递 Context | 显式替代方案 |
| onCleanup | ctx.defer()、watch 的 onCleanup | 已覆盖两种生命周期 |
| createResource | ctx.resource() | 基础覆盖 |
| For | For | 已覆盖 |
| ErrorBoundary | ErrorBoundary | 已覆盖，异常路径不完整 |
| Portal | underreact/x/ui/portal | 已覆盖，独立 root 存在边界问题 |

### 4.2 核心缺失 — 建议下一版本补齐

下表的优先级为建议实现顺序，不计入第 2 节的 Bug 统计。

| API 或能力 | 用途 | 建议 | 优先级 |
|---|---|---|---|
| createElement | 支持 automatic runtime 的回退输出 | 在根入口导出兼容实现 | P1 |
| 公共 untrack() | 显式隔离多个依赖读取 | 直接导出现有实现 | P1 |
| ctx.effect() | 自动收集依赖的 Context 绑定副作用 | 支持每轮 cleanup 和主动停止 | P1 |
| ctx.watch() 返回 stop | 提前停止长生命周期订阅 | 返回幂等 disposer，仍受 ctx 托管 | P1 |
| 每轮 watch scope | 管理嵌套 watcher、resource 和异步工作 | 显式传入本轮派生 Context | P1 |
| JSX 返回值统一 | 允许组件返回文本、数组、signal、thunk | 统一 Component、JSX.ElementType 和 renderer 能力 | P1 |
| DOM 内容互斥 | 防止 innerHTML 与 children 破坏锚点 | 类型约束及开发模式检查 | P1 |
| 类型化事件目标 | 改善 e.currentTarget.value 等 DX | 泛型化 DOM EventHandler | P1 |

建议的 API 形态，当前版本尚未提供：

```ts
ctx.effect(onCleanup => {
  const id = selectedId.get();
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  void loadDetails(id, controller.signal);
});
```

该设计复用现有依赖收集机制，同时保持资源所有权显式。

#### JSX 返回值类型不一致

`src/dom.ts:20-42,343-390` 的 ChildValue 与 materializeChild 支持 string、number、boolean、null、undefined、Node、JSXElement、ReadonlySignal、thunk 和递归数组。但 Component 和 `src/jsx-runtime.ts:220-225` 的 JSX.Element 只允许其中一部分。

TypeScript 实测：

```tsx
const Label = () => "hello";
<Label />
```

```text
'Label' cannot be used as a JSX component.
Type 'string' is not assignable to type 'Element'.
```

同样限制还影响以下返回值：

```tsx
const Header = () => [<h1>Title</h1>, <hr />];
const Counter = () => () => count.get();
```

建议引入 ComponentResult，通过 JSX.ElementType 放宽函数组件返回值，同时保留 JSX 表达式自身合理的推导，避免所有 div 都被推导成过宽的 ChildValue。同步核对 mount 的根函数歧义（B13）。

### 4.3 常用缺失 — 提升业务开发体验

按 `src/index.ts:1-39`、`src/context.ts:18-33` 和 `src/jsx-runtime.ts:34-94` 的公开能力评估。

| API | 用途 | 建议实现方向 | 优先级 |
|---|---|---|---|
| mergeProps | 合并默认值和调用方 props | 保留 signal/thunk，按需支持 descriptor | P2 |
| splitProps | 拆分业务 props 与 DOM props | 类型安全的分组返回 | P2 |
| children | 规范化并缓存 children | 明确 thunk 求值及数组扁平化语义 | P2 |
| createContext/useContext | 主题、配置、依赖注入 | typed token 与显式 ctx.provide/inject | P2 |
| Show | 稳定的条件分支 | 条件真值不变时保持子树 | P2 |
| Index | 基于位置复用列表 DOM | 每个位置一个 item signal | P2 |
| Switch/Match | 多分支控制流 | 明确匹配优先级及作用域销毁 | P2 |
| Dynamic | 动态 tag 或组件切换 | 仅在 type 变化时重建 | P2 |
| createUniqueId | label、ARIA 控件关联 | 客户端稳定 ID | P2 |
| lazy | 动态 import 和代码分割 | 与 Resource 和 ErrorBoundary 配合 | P2 |
| classList | 条件 class 管理 | 支持动态 token 集合，定义与 class 共存规则 | P2 |
| ref 组合 | 多库共享同一 DOM 节点 | 提供 mergeRefs 和返回 cleanup 的协议 | P2 |

其中优先推荐 Show。当前写法：

```tsx
{() => user.get() && <Profile user={user} />}
```

若 user 被替换为另一个非空对象，`src/dom.ts:491-505` 仍会重新挂载整个 Profile 分支。可手动使用 `computed(() => Boolean(user.get()))` 隔离真值变化，Show 则可把这一行为作为默认选项。

### 4.4 JSX IntrinsicElements 与 DOM 类型缺口

依据 `src/jsx-runtime.ts:31-94,96-218,220-295` 及 `src/dom.ts:149-297`。新增指令或 property 类型时需要同时实现运行时语义。

| 类型领域 | 当前情况 | 补全建议 |
|---|---|---|
| HTML 标签 | 手写常见标签，其他回退到 DOMAttributes&lt;any&gt; | 从 HTMLElementTagNameMap 建立基础映射 |
| SVG | 覆盖常见图元和属性 | 根据 SVGElementTagNameMap 补全 |
| MathML | 无专门类型和命名空间 | 增加 MathML 类型及 renderer 支持 |
| currentTarget | 普通 EventTarget，可能为 null | Event 与具体 currentTarget 类型交叉 |
| ref | 仅单回调，返回值忽略 | 支持组合和明确清理协议 |
| classList | 缺失 | Reactive class token map |
| textContent | 缺失 | 添加 DOM property 路径 |
| `prop:*` | 缺失 | 强制 property 写入 |
| `attr:*` | 缺失 | 强制 attribute 写入 |
| `on:*` | 缺失 | 原样保留事件名称和大小写 |
| `use:*` | 缺失 | 可选显式 directive 扩展点 |
| Custom Elements | 宽泛回退，定制属性类型有限 | 支持声明合并和泛型事件 |
| `data-*`、`aria-*` | 已有基础支持 | 明确 boolean 序列化、null 删除规则 |

以下代码实际类型检查失败：

```tsx
<input onInput={e => console.log(e.currentTarget.value)} />
```

错误包括 currentTarget 可能为空，以及 EventTarget 没有 value 属性。可考虑：

```ts
type EventHandler<T extends Element, E extends Event> =
  (event: E & { currentTarget: T }) => void;
```

仅强化同步回调中的 currentTarget。原生事件的 target 可能是子节点，不宜无条件断言为绑定元素。

#### ref 返回 cleanup 的类型漏洞

```tsx
<div ref={el => {
  const observer = new ResizeObserver(() => {});
  observer.observe(el);
  return () => observer.disconnect();
}} />
```

TypeScript 允许将返回函数的回调赋给返回 void 的回调类型。但 `src/dom.ts:443-445` 忽略返回值，清理函数不会注册。当前应使用 ctx.defer。如果未来支持 ref cleanup，需明确只接收函数返回值，避免误处理赋值表达式等返回结果。

### 4.5 可选增强 — 保持架构克制

| API | 用途 | 建议 |
|---|---|---|
| Suspense | 协调多个异步资源的 loading 状态 | 等 Resource API 成熟后引入 |
| startTransition | 非紧急更新调度 | 暂缓，会扩大同步调度复杂度 |
| createRenderEffect | 专门渲染阶段副作用 | 优先保持内部能力 |
| createComputed | eager computation | 通过 ctx.effect 覆盖多数需求 |
| getOwner/runWithOwner | 隐式所有权恢复 | 保留显式 Context 设计 |
| SSR / Hydration | 服务端输出与节点复用 | 独立评估，暂不纳入核心 |
| Event Delegation | 减少大量重复监听器 | 先做真实列表 benchmark |
| Template compiler | 静态提升、DOM 克隆 | 作为可选插件探索 |

项目强调 Go-style 和显式 Context，见 `README.md:5-8,99-103`。额外引入全局 Owner 栈会形成两套生命周期模型，建议继续围绕显式 Context 演进。

### 4.6 开发模式与 DevTools

`src/jsx-dev-runtime.ts:1` 直接将生产 jsx 工厂重新导出为 jsxDEV：

```ts
export { jsx as jsxDEV, Fragment, type JSX } from "./jsx-runtime";
```

标准开发模式传入的 source metadata 和额外参数未被使用。建议按照以下顺序建设诊断能力：

| 诊断 | 优先级 | 触发点 |
|---|---|---|
| Duplicate For key | 高 | `src/for.ts:87-91` |
| 循环依赖路径及节点名称 | 高 | `src/signal.ts:255-258` |
| Effect 重入次数与触发源 | 高 | `src/signal.ts:89-97` |
| innerHTML 与 children 冲突 | 高 | `src/dom.ts:423-430` |
| 已 dispose Context 上创建 watcher | 中 | `src/context.ts:164-166` |
| 不支持的 ref 返回结果 | 中 | `src/dom.ts:443-445` |
| 静态 .get()、read()、提前快照 | 中 | `scripts/check-underreact.ts:38-121` |
| Component mount/dispose 追踪 | 中 | `src/dom.ts:407-415` |
| Signal 依赖图、订阅数、重算次数 | 中 | `src/signal.ts:179-458` |

建议先提供可 tree-shake 的开发钩子，再考虑独立 DevTools 面板。避免通过全局强引用集合长期持有所有 signal、DOM 和 Context。

<a id="next"></a>

## 5. 下一步建议与回归测试

以下清单是后续实现的验收目标，未勾选表示尚未作为回归测试落地。

### 任务一：修复响应式图的异常恢复和初始化事务

**优先级最高。** 涉及 `src/signal.ts`、`src/context.ts`、`tests/signal.test.ts`、`tests/context.test.ts`、`tests/audit-regressions.test.tsx`。处理 B01、B02、B03、B04、B14、B16，以及未订阅 computed 的指数级校验。

- [ ] 多层 computed 链中间节点抛错，后续合法输入自动恢复。
- [ ] 下游 computed 能捕获上游计算异常并返回 fallback。
- [ ] 直接循环、间接循环重复读取均产生稳定错误。
- [ ] 动态进入循环后 dispose，所有上游 observer 正确释放。
- [ ] immediate watcher 首次写入自身 source，观察结果为 [0, 1]。
- [ ] immediate callback 注册多个 cleanup 后抛错，全部 LIFO 执行一次。
- [ ] cleanup 读取无关 signal 不建立订阅。
- [ ] cleanup dispose 当前 Context 后不再调用新 callback。
- [ ] 超过 100 层的有限无环更新链正常完成，真实循环仍被阻止。
- [ ] 连续 16 层钻石依赖的无写入重复读取具有有界校验次数。
- [ ] 现有 lazy、batch、动态依赖切换和 glitch-free 语义保持不变。

**验收标准**：异常恢复无需手动 get，失败初始化没有残留订阅或 cleanup。

### 任务二：统一 DOM range、列表及异常边界的所有权

涉及 `src/dom.ts`、`src/for.ts`、`src/error-boundary.ts`、`src/context.ts`、`x/ui/portal.ts`、`x/ui/dialog.ts`。优先处理 B05、B06、B08、B09、B10、B11、B12，明确 B15、B17、B18 的行为，并加入稳定行跳过优化。

- [ ] Fragment 同级 ref 在首次挂载时隐藏、创建、替换前一个动态节点。
- [ ] 数组嵌套 Fragment，从空数组到多节点再返回空数组。
- [ ] 重复 key 初始挂载失败时不残留 DOM 或 Context。
- [ ] 重复 key 更新失败时保持原列表完整。
- [ ] keyed row 调序后保持 DOM identity、输入值和组件状态。
- [ ] 多节点 row 内部动态分支更新后再移动、删除。
- [ ] ErrorBoundary 的 fallback 再抛错，由外层 boundary 接管，reset 后清理完整。
- [ ] 分别测试 watcher、onMount 和渲染异常，按照明确的边界契约传播。
- [ ] Portal 初始化失败后滚动锁、Escape handler、宿主节点全部恢复。
- [ ] Portal 和 Dialog 的动态 children 与 render prop 分开验证。
- [ ] createConfirm 发布时同步 resolve，Promise 恰好完成一次。
- [ ] 动态 option 列表更新后 select.value 与 signal 一致。
- [ ] foreignObject 中新增 For 行及 fallback 使用 XHTML 命名空间。
- [ ] innerHTML 与 children 冲突得到明确诊断。

select、focus、namespace 和 Portal 全局行为应同时进入真实浏览器 E2E，避免仅依赖 happy-dom。

### 任务三：补齐 automatic JSX 兼容性、类型和公共 API

涉及 `src/index.ts`、`src/jsx-runtime.ts`、`src/jsx-dev-runtime.ts`、`src/dom.ts`、`src/router.ts`、`scripts/check-underreact.ts`、`package.json`。优先处理 B07，明确 B13 和 B19。建议将 JSX 编译契约测试独立于 DOM 测试。

- [ ] TypeScript react-jsx、react-jsxdev 均可编译并运行 key-after-spread。
- [ ] Vite/Oxc 开发及生产构建可正常解析所有 runtime helper。
- [ ] spread 前后 key、children、undefined 和 class 别名的覆盖顺序符合约定。
- [ ] primitive、数组、getter、signal 返回值组件通过类型检查。
- [ ] mount 根组件与动态根节点的类型和运行时行为一致。
- [ ] input、textarea、select 的 currentTarget 精确推导。
- [ ] 自定义事件名称大小写保持一致。
- [ ] untrack 正确从公共入口导出。
- [ ] 仅导入 signal 的生产 bundle 不包含默认 Router。
- [ ] JSX checker 能识别更多 read() 及提前求值形式。

## 最终判断

建议下一阶段以 **Runtime Correctness & JSX Compatibility** 为目标。继续保留组件一次执行、显式 Signal 绑定、可跨异步边界传递的 Context 所有权，以及无需自定义编译插件的标准 TSX 工作流。

最值得先投入的是响应式异常恢复和 DOM 节点范围的生命周期一致性。完成后再补充类型系统、ctx.effect、Show 和 Props 工具。Suspense、SSR 和模板编译器可等现有核心语义稳定、基准显示明确需求后再评估。
