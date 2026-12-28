import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowRight, Check, Code2, Copy, Download, FileText, FolderOpen, LoaderCircle, RotateCcw, ShieldCheck, Terminal } from "@/components/icons/controls";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { pluginsApi } from "@/lib/pluginsApi";
import { communityMethods, type CommunityMethod } from "../../../packages/plugin-sdk/community";
import library from "../../../packages/community-examples/aria-library-template.js?raw";
import basic from "../../../packages/community-examples/musicfree-start.js?raw";
import discovery from "../../../packages/community-examples/discovery-template.js?raw";
import localMedia from "../../../packages/community-examples/local-media-template.js?raw";

const templates = [
  { name: "完整曲库", file: "aria-library-template.js", code: library, method: "search" },
  { name: "基础搜索", file: "musicfree-start.js", code: basic, method: "search" },
  { name: "推荐与漫游", file: "discovery-template.js", code: discovery, method: "getDiscovery" },
  { name: "本地媒体", file: "local-media-template.js", code: localMedia, method: "importLocalMedia" },
] as const;
const methods = Object.keys(communityMethods) as CommunityMethod[];
const sample = (method: CommunityMethod) => JSON.stringify(communityMethods[method].args, null, 2);

export function PluginWorkbench({ onDocs, onInstall, onInstalled }: { onDocs: () => void; onInstall: () => void; onInstalled: () => void }) {
  const [selected, setSelected] = useState(0);
  const [code, setCode] = useState<string>(library);
  const [filename, setFilename] = useState<string>(templates[0].file);
  const [method, setMethod] = useState<CommunityMethod>("search");
  const [args, setArgs] = useState(sample("search"));
  const [result, setResult] = useState<{ value: unknown; elapsedMs: number }>();
  const [running, setRunning] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const spec = communityMethods[method];
  const local = /@ariaCapabilities\s+local-media\b/i.test(code);
  async function installLocal() {
    if (!local || installing) return;
    setInstalling(true);
    setError("");
    try {
      await pluginsApi.installCommunityScript({ filename, code, protocol: "musicfree", createOnly: true });
      onInstalled();
    } catch (err) {
      setError(err instanceof Error ? err.message : "安装失败");
    } finally { setInstalling(false); }
  }

  useEffect(() => () => request.current?.abort(), []);
  function invalidate() {
    request.current?.abort();
    setRunning(false);
    setError("");
    setNotice("");
    setResult(undefined);
  }
  function selectMethod(next: CommunityMethod) {
    invalidate();
    setMethod(next);
    setArgs(sample(next));
  }
  async function canReplace() {
    return code === templates[selected]?.code || await confirm({
      title: "替换当前代码？", description: "未导出的修改会丢失。", confirmLabel: "替换代码",
    });
  }
  async function chooseTemplate(index: number) {
    if (!await canReplace()) return;
    const template = templates[index];
    setSelected(index);
    setFilename(template.file);
    setCode(template.code);
    selectMethod(template.method);
  }
  async function openFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".js") || file.size > 524288) {
      setError("请选择不超过 512 KiB 的 .js 脚本。");
      return;
    }
    if (!await canReplace()) return;
    try {
      const content = await file.text();
      setCode(content);
      setSelected(-1);
      setFilename(file.name);
      selectMethod(/@ariaCapabilities\s+local-media\b/i.test(content) ? "importLocalMedia" : "search");
    } catch { setError("无法读取脚本文件。"); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript;charset=utf-8" }));
    const link = document.createElement("a");
    link.download = filename;
    link.href = url;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(code); setNotice("代码已复制"); }
    catch { setError("剪贴板不可用，请在编辑区选择代码复制。"); }
  }
  async function run() {
    if (running || !code.trim()) return;
    invalidate();
    let parsed: unknown;
    try { parsed = JSON.parse(args); } catch { setError("参数的 JSON 格式不正确，可恢复示例参数重试。"); return; }
    if (!Array.isArray(parsed)) { setError("参数需要写成 JSON 数组，无参数时填写 []。"); return; }
    const controller = new AbortController();
    request.current = controller;
    setRunning(true);
    try {
      const output = await pluginsApi.previewCommunityMethod(code, method, parsed, controller.signal);
      if (!controller.signal.aborted) setResult(output);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "试跑失败");
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  return (
    <section className="workbench" aria-label="脚本工作台">
      <div className="workbench-templates">
        <div role="group" aria-label="选择模板" className="aria-segment inline-flex rounded-full p-1">
          {templates.map((template, index) => (
            <button type="button" key={template.file} aria-pressed={selected === index}
              className={`aria-segment-item rounded-full px-3 py-1.5 ${selected === index ? "is-active" : ""}`}
              onClick={() => void chooseTemplate(index)}>{template.name}</button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <input type="file" ref={fileInput} accept=".js" hidden onChange={openFile} />
          <Button variant="ghost" size="sm" onClick={() => fileInput.current?.click()}><FolderOpen /> 打开脚本</Button>
          <Button variant="glass" size="sm" onClick={download} disabled={!code.trim()}><Download /> 导出 .js</Button>
        </div>
      </div>
      <div className="workbench-grid">
        <div className="bench-editor">
          <header>
            <Code2 className="size-5" />
            <span className="min-w-0 flex-1 truncate" title={filename}>{filename}</span>
            <button type="button" onClick={() => void chooseTemplate(Math.max(0, selected))}
              aria-label="恢复模板" title="恢复模板"><RotateCcw /></button>
            <button type="button" onClick={copy} aria-label="复制代码" title="复制代码">
              {notice ? <Check /> : <Copy />}
            </button>
          </header>
          <textarea aria-label="脚本代码" spellCheck={false} autoComplete="off" className="scrollbar-thin"
            value={code} onChange={event => {
              invalidate();
              const value = event.target.value;
              const nextLocal = /@ariaCapabilities\s+local-media\b/i.test(value);
              if (nextLocal !== local) selectMethod(nextLocal ? "importLocalMedia" : "search");
              setCode(value);
            }}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                event.preventDefault();
                void run();
              }
            }} />
          <footer><ShieldCheck />离线沙箱 · 不联网、不安装<span role="status">{notice || code.split("\n").length + " 行"}</span></footer>
        </div>
        <div className="bench-inspector">
          <div className="bench-methods" role="group" aria-label="可调试接口">
            {methods.filter(key => (key === "importLocalMedia") === local).map(key => <button type="button" key={key} aria-pressed={key === method}
              onClick={() => selectMethod(key)} title={key}>{communityMethods[key].label}</button>)}
          </div>
          <div className="bench-signature">
            <code>{method}({spec.params})</code>
            <p>{spec.hint}</p>
            <small>返回 <code>{spec.result}</code></small>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="preview-params" className="font-semibold">调用参数</label>
            <button type="button" onClick={() => selectMethod(method)} className="text-xs text-[var(--text-secondary)]">恢复示例</button>
          </div>
          <textarea id="preview-params" spellCheck={false} rows={3} className="scrollbar-thin"
            value={args} onChange={event => { invalidate(); setArgs(event.target.value); }} />
          <div className="bench-run">
            <strong>运行结果</strong>
            <span role="status" className="text-xs text-[var(--text-secondary)]">{result && `已完成 · ${result.elapsedMs} ms`}</span>
            <Button size="sm" onClick={() => void run()} disabled={running || !code.trim()}>
              {running ? <LoaderCircle className="animate-spin" /> : <Terminal />}
              {running ? "执行中" : "试跑"}
            </Button>
          </div>
          {error ? <p role="alert" className="bench-error">{error}</p>
            : <pre className="bench-output scrollbar-thin" aria-label="接口返回值">{result
              ? JSON.stringify(result.value, null, 2) : "点击「试跑」或按 Ctrl + Enter 查看返回值。"}</pre>}
        </div>
      </div>
      <div className="bench-note">
        <p>{local ? "试跑只使用示例数据。安装后，在插件卡片点击「选择文件夹」。本地解析全程离线。" : "模板使用示例数据。接入自己的授权服务后，导出脚本并在「第三方插件」中导入，核对网络权限。"}</p>
        <Button size="sm" variant="ghost" onClick={onDocs}><FileText /> 接口文档</Button>
        {local
          ? <Button size="sm" disabled={installing || running} onClick={() => void installLocal()}>{installing ? "安装中…" : "安装本地插件"}</Button>
          : <Button size="sm" variant="glass" onClick={onInstall}>第三方插件 <ArrowRight /></Button>}
      </div>
    </section>
  );
}
