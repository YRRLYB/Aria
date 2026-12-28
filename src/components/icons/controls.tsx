import type { ReactNode, SVGProps } from "react";
import { AriaIcon, type AriaIconName } from "./aria";

// Aria's desktop controls use the same 24-unit grid, soft endpoints and
// independently tintable record dot as the artwork in /aria-icons.
type Props = SVGProps<SVGSVGElement>;
function glyph(name: string, drawing: ReactNode) {
  function ControlIcon(props: Props) {
    return <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth={1.85} strokeLinejoin="round"
      strokeLinecap="round" data-aria-icon={name} {...props}>{drawing}</svg>;
  }
  ControlIcon.displayName = name;
  return ControlIcon;
}

function line(d: string, opacity = 1) {
  return <path d={d} opacity={opacity} />;
}

function dot(cx: number, cy: number, r = 1.6) {
  return <circle cx={cx} cy={cy} r={r} fill="var(--aria-dot, currentColor)" stroke="none" />;
}

function circle(cx: number, cy: number, r: number, opacity = 1) {
  return <circle cx={cx} cy={cy} r={r} opacity={opacity} />;
}

function box(x: number, y: number, width: number, height: number, rx = 3) {
  return <rect x={x} y={y} width={width} height={height} rx={rx} />;
}

// Reuse the actual player and navigation artwork for matching actions.
function original(name: AriaIconName) {
  return function OriginalIcon({ className }: Props) {
    return <AriaIcon name={name} className={`size-4 shrink-0 ${className ?? ""}`} />;
  };
}

export const Play = original("play");
export const Pause = original("pause");
export const Heart = original("heart");
export const Shuffle = original("shuffle");
export const Volume2 = original("volume");
export const VolumeX = original("volume-mute");
export const SlidersHorizontal = original("sliders");
export const X = original("close");
export const Cloud = original("nav-cloud");
export const Radar = original("nav-radar");
export const Compass = original("nav-explore");
export const BarChart3 = original("nav-stats");
export const NowPlaying = original("nav-player");
export const Artists = original("nav-artists");
export const Daily = original("nav-daily");

export const Home = glyph("home", <>
  {line("M3.5 11.3Q3.5 9.9 4.8 8.8l5.1-4.2q2.1-1.8 4.2 0l5.1 4.2q1.3 1.1 1.3 2.5v5.2q0 4-4 4h-9q-4 0-4-4Z")}
  {line("M8.4 16v-2.4m3.6 2.4v-6")}{dot(15.6,15,1.25)}
</>);
export const Search = glyph("search", <>{circle(10.6,10.4,6.9)}{line("m15.7 15.4 4.8 4.8")}{line("M7.4 10.3A3.3 3.3 0 0 1 10.6 7",.45)}</>);
export const Clock3 = glyph("clock", <>{circle(12,12,8.7)}{line("M12 7.1V12l3.5 2")}{dot(12,12,1.35)}</>);
export const History = glyph("history", <>{line("M4 8a8.6 8.6 0 1 1-.3 7M3.6 4v4.7h4.6M12 7.8V12l3 1.8")}{dot(12,12,1.3)}</>);
export const ListMusic = glyph("playlist", <>{line("M3 5.3h12M3 11h6M3 16.7h4M16 16V9.8l5-1.6v3.2")}{dot(13.6,16.9,2.85)}</>);
export const Music2 = glyph("note", <>{line("M11 16.2v-11l8-1.9v5.1l-8 2")}{dot(8,17.2,3.6)}</>);
export const Music4 = glyph("duet", <>{line("M9 17V6.3l10-2.7v11.1M9 10l10-2.7")}{dot(6.7,17.7,3)}{dot(16.7,15.4,3)}</>);
export const AudioLines = glyph("equalizer", <>{line("M4 11v3m4-7v10m4-13v16m4-11v7")}{dot(20,12.5)}</>);
export const Activity = glyph("signal", <>{line("M3 12.4h3.3l3-8.1 4.4 15.4 3.1-9.4 1.2 2.1")}{dot(21,12.4,1.4)}</>);
export const Disc3 = glyph("record", <>{circle(12,12,8.8)}{line("M6.5 12A5.5 5.5 0 0 1 12 6.5M17.5 12a5.5 5.5 0 0 1-5.5 5.5",.48)}{dot(12,12,2.4)}</>);
export const Album = glyph("album", <>{box(3.5,3.5,17,17,4)}{circle(12.3,12,5.2)}{dot(12.3,12,1.45)}{line("M6.5 8v8",.4)}</>);
export const Library = glyph("library", <>{box(3.4,4,5.2,16,2.2)}{line("M12 5v14m3.5-13.7 4.8 13.4")}{dot(6,16.2,1.1)}</>);
export const Layers = glyph("layers", <>{line("m3 8 9-4.6L21 8l-9 4.5ZM3.4 12.5 12 17l8.6-4.5")}{line("m4 17 8 4 8-4",.52)}</>);
export const Headphones = glyph("headphones", <>{line("M3.7 14.5V12a8.3 8.3 0 1 1 16.6 0v2.5")}{box(3.6,12,4.6,8,2.2)}{box(15.8,12,4.6,8,2.2)}</>);
export const Radio = glyph("radio", <>{dot(12,12,2.4)}{line("M8.1 8a5.7 5.7 0 0 0 0 8m7.8-8a5.7 5.7 0 0 1 0 8")}{line("M5.3 5A9.7 9.7 0 0 0 5.3 19M18.7 5a9.7 9.7 0 0 1 0 14",.55)}</>);
export const Video = glyph("mv", <>{box(3,5.6,12,12.8,3.4)}{line("m15 10 6-3v10l-6-3")}{dot(7,9.7,1.3)}</>);
export const PictureInPicture2 = glyph("picture-in-picture", <>{box(2.7,4.7,18.6,14.6,3.4)}<rect x="11.8" y="11" width="6.8" height="5.5" rx="1.5" stroke="none" fill="currentColor"/>{line("m6.1 8 2.4 2.4",.6)}</>);
export const Captions = glyph("captions", <>{box(3,4.8,18,14.4,4)}{line("M6.6 11.4h6.7M6.6 15h3m3.3 0h4.5")}{dot(16.9,11.4,1.25)}</>);
export const BookOpen = glyph("booklet", line("M12 6Q7 3 3 5v13q4-2 9 1 5-3 9-1V5q-4-2-9 1v13"));
export const ListPlus = glyph("add-to-list", <>{line("M3.5 5.6h14M3.5 11H10M3.5 16.4H8M16.8 11.5v8M12.8 15.5h8")}{dot(16.8,15.5,1.4)}</>);
export const ListEnd = glyph("queue-end", <>{line("M3.5 5h14M3.5 10.4H12M3.5 15.8H9M17.5 10v10m-3.3-3.4 3.3 3.4 3.3-3.4")}</>);
export const FastForward = glyph("seek-forward", <>{line("M4 6.5 12 12l-8 5.5zM12.5 6.5l8 5.5-8 5.5z")}</>);
export const Rewind = glyph("seek-back", line("M20 6.5 12 12l8 5.5zM11.5 6.5l-8 5.5 8 5.5z"));

export const ArrowLeft = glyph("back", line("M19.5 12h-15m6.5-6.5L4.5 12l6.5 6.5"));
export const ArrowRight = glyph("forward", line("M4.5 12h15M13 5.5l6.5 6.5-6.5 6.5"));
export const ArrowDown = glyph("down", line("M12 4v15.5M5.5 13l6.5 6.5 6.5-6.5"));
export const ArrowUp = glyph("up", line("M12 20V4.5M5.5 11 12 4.5l6.5 6.5"));
export const ArrowLeftRight = glyph("switch-source", <>{line("M4 8h15l-4-4M20 16H5l4 4")}{dot(19.3,8,1.55)}{dot(4.7,16,1.55)}</>);
export const ArrowUpDown = glyph("sort", line("M7.3 19V4.5l-4 4M16.7 5v14.5l4-4"));
export const ArrowUpRight = glyph("open", line("m5.5 18.5 13-13h-9m9 0v9"));
export const ChevronLeft = glyph("previous", line("m14.7 5.5-6.3 6.5 6.3 6.5"));
export const ChevronRight = glyph("next", line("m9.3 5.5 6.3 6.5-6.3 6.5"));
export const ChevronDown = glyph("expand", line("m5.5 9.3 6.5 6.3 6.5-6.3"));
export const Plus = glyph("add", line("M12 4.5v15M4.5 12h15"));
export const Minus = glyph("minimize", line("M4.5 12h15"));
export const Maximize2 = glyph("maximize", line("M4 13.5V20h6.5M20 10.5V4h-6.5M4 20l5.8-5.8M20 4l-5.8 5.8"));
export const ExternalLink = glyph("external", line("M10 4H7q-3 0-3 3v10q0 3 3 3h10q3 0 3-3v-3M14.3 3.7H20V9.4M20 3.7l-9.5 9.5"));
export const Check = glyph("check", line("m4.6 12.5 4.9 5 10-11"));
export const CheckCircle2 = glyph("checked", <>{circle(12,12,8.9)}{line("m8 12.4 2.7 2.8 5.6-6")}</>);
export const LoaderCircle = glyph("loading", <>{line("M19.2 7.4a8.5 8.5 0 1 1-9.8-3.5")}{dot(14.7,3.9,1.65)}</>);
export const RefreshCw = glyph("sync", line("M20.3 9a8.7 8.7 0 0 0-16-1M20.3 4v5h-5.1M3.7 15a8.7 8.7 0 0 0 16 1M3.7 20v-5h5.1"));
export const RotateCcw = glyph("reset", line("M4.2 4.5v5.1h5.2M4.2 9.6a8.2 8.2 0 1 1 1.9 8"));
export const RotateCw = glyph("retry", line("M19.8 4.5v5.1h-5.2M19.8 9.6a8.2 8.2 0 1 0-1.9 8"));
export const GripVertical = glyph("drag", <>{[5.5,12,18.5].map(y => <g key={y}>{dot(8.8,y,1.75)}{dot(15.2,y,1.75)}</g>)}</>);

const folder = line("M3 8.2q0-3.6 3.6-3.6H10l2.3 2.5h5.1Q21 7.1 21 11");
export const FolderOpen = glyph("folder", <>{folder}{line("M3 8v8.5q0 3 3.1 3h10.7q2.4 0 3.1-2.2l1.3-5.8H8.5q-2.5 0-3 2.7l-1 4")}</>);
export const FolderPlus = glyph("add-folder", <>{folder}{line("M3 8v8.7q0 3 3.1 3H11m6-6v7m-3.5-3.5h7")}</>);
export const FolderSearch = glyph("local", <>{folder}{line("M3 8v8.2q0 3 3.1 3H11m5.2-2 4.1 3.5")}{circle(13.2,14.3,4.3)}{dot(13.2,14.3,1.15)}</>);
export const FolderInput = glyph("import-folder", <>{folder}{line("M3 8v8.7q0 3 3.1 3H12m8.7-4.8H11l3.2-3.2M11 14.9l3.2 3.2")}</>);
export const FolderSync = glyph("update-folder", <>{folder}{line("M3 8v8.7q0 3 3.1 3H8m4-5.5a4.3 4.3 0 0 1 8 0v-3m0 3h-3m3 3a4.3 4.3 0 0 1-8 0v3m0-3h3")}</>);
export const Server = glyph("server", <>{box(3,3.6,18,7,2.5)}{box(3,13.4,18,7,2.5)}{dot(7.2,7.1,1.3)}{dot(7.2,16.9,1.3)}{line("M12 7h5m-5 10h5",.5)}</>);
export const HardDrive = glyph("disk", <>{box(3,11,18,8.5,3)}{line("m3.6 12.3 2.2-6.2q.6-1.8 3-1.8h6.4q2.4 0 3 1.8l2.2 6.2")}{dot(16.8,15.4)}{line("M7 15.4h4",.5)}</>);
export const Monitor = glyph("screen", <>{box(3,4,18,13,3)}{line("M12 17v3.5m-4 0h8")}{dot(12,13.5,1.1)}</>);
export const Keyboard = glyph("keyboard", <>{box(2,5.5,20,13,3.4)}{line("M8 15.5h8")}{[5.5,8.75,12,15.25,18.5].map(x => <g key={x}>{dot(x,9,1)}{dot(x,12,1)}</g>)}</>);
export const Upload = glyph("upload", line("M12 15V3.8l-4.3 4.3M12 3.8l4.3 4.3M4 14v2.1q0 4 4 4h8q4 0 4-4V14"));
export const Download = glyph("download", line("M12 3.6v11.2l-4.3-4.3m4.3 4.3 4.3-4.3M4 15v1.1q0 4 4 4h8q4 0 4-4V15"));
export const Save = glyph("save", <>{line("M4 7q0-3 3-3h9.4l3.6 4v9q0 3-3 3H7q-3 0-3-3ZM8 4v5h6V4")}{dot(12,14.9,2.4)}</>);
export const FileText = glyph("text", line("M13.5 3.4H8Q4.8 3.4 4.8 7v10q0 3.6 3.2 3.6h8q3.2 0 3.2-3.6V9l-5.7-5.6V9h5.7M8.7 12.3h6.6m-6.6 4h4"));
export const Copy = glyph("copy", <>{box(8,8,12.5,12.5,3.4)}{line("M4.4 15.2Q3.5 14.6 3.5 13V7Q3.5 3.5 7 3.5h6q1.7 0 2.1 1",.75)}</>);
export const ClipboardPaste = glyph("paste", <>{box(8.2,3.2,7.6,4.2,1.8)}{line("M8 5.5H7q-3 0-3 3v9q0 3 3 3h10q3 0 3-3v-9q0-3-3-3h-1M12 10v6m-3-3 3 3 3-3")}</>);
export const Pencil = glyph("edit", <>{line("M4 20l1-5.2L15.7 4.1q1.6-1.5 3.6.6t.6 3.6L9.2 19ZM13 6.8l4.2 4.2")}{line("M5.9 15.2 9 18.3",.43)}</>);
export const Trash2 = glyph("delete", <>{line("M3.3 6.4h17.4M9 6.4V5q0-2 2-2h2q2 0 2 2v1.4m-9.5 0 .8 11.2q.2 3.2 3.2 3.2h5q3 0 3.2-3.2l.8-11.2")}{line("m10 10.6.3 6m3.7-6-.3 6",.65)}</>);
const landscape = <>{line("M4.2 17.2 9 12l3.6 3.4 2.3-2.4 5.2 4.7")}{dot(9,8.5,1.6)}</>;
export const Image = glyph("picture", <>{box(3.4,3.4,17.2,17.2,4.3)}{landscape}</>);
export const ImagePlus = glyph("add-picture", <>{line("M12 3.4H8q-4.6 0-4.6 4.6v8q0 4.6 4.6 4.6h8q4.6 0 4.6-4.6v-4M18.4 2.3v7m-3.5-3.5h7")}{landscape}</>);
export const Link2 = glyph("link", line("m10.6 7.1 2.2-2.2a4.7 4.7 0 0 1 6.6 6.6l-2.2 2.2m-6.7 5.5a4.7 4.7 0 0 1-6.6-6.6l2.4-2.4m4.2 9 2-2M8.9 15.1l6.2-6.2"));
export const CalendarDays = glyph("calendar", <>{box(3.5,5.4,17,15.2,3.6)}{line("M8 3v4m8-4v4M4 10h16")}{dot(8,14.8,1.4)}{dot(12,14.8,1.4)}{dot(16,14.8,1.4)}</>);
export const Package = glyph("plugin", <>{line("m12 3 8.5 4.3v9.5L12 21l-8.5-4.2V7.3ZM3.5 7.3l8.5 4.3 8.5-4.3M12 11.6V21M8 5l8.5 4.3")}{dot(16.5,9.3,1.5)}</>);
export const Code2 = glyph("code", <>{line("m7.4 7.1-5 4.9 5 4.9m9.2-9.8 5 4.9-5 4.9")}{line("M14.2 4.6 9.8 19.4",.6)}</>);
export const Terminal = glyph("console", <>{box(2.5,4,19,16,3.8)}{line("m6.7 8.7 3 3.2-3 3.2m6.3 0h4.3")}</>);
export const GitCompare = glyph("compare", <>{circle(6.3,5.8,2.3)}{circle(17.7,18.2,2.3)}{line("M6.3 8v6q0 4.3 4.2 4.3h.8m6.4-2.3v-6q0-4.3-4.2-4.3h-.8")}</>);

const portrait = <>{circle(9,8.3,3.9)}{line("M2.7 19.8q.4-4.5 6.3-4.5t6.3 4.5")}</>;
export const UserRound = glyph("account", <>{circle(12,8,4.3)}{line("M4.6 20.2q.8-5.1 7.4-5.1t7.4 5.1")}</>);
export const UserPlus = glyph("invite", <>{portrait}{line("M18.4 7.8v6.7M15 11.2h6.8")}</>);
export const UserMinus = glyph("remove-member", <>{portrait}{line("M15 11.2h6.8")}</>);
export const Users = glyph("group", <>{portrait}{line("M15.6 5.6a3.5 3.5 0 1 1 .1 6.9m1.4 3.1q3.7.5 4.1 4.1")}</>);
export const UsersRound = glyph("listen-together", <>{portrait}{line("M16.5 11.7V5.6l4.7-1.3M17 15.3q3.7.5 4.1 4.3")}{dot(15.2,11.5,2.1)}</>);
export const QrCode = glyph("scan", <>{box(3,3,6.6,6.6,1.8)}{box(14.4,3,6.6,6.6,1.8)}{box(3,14.4,6.6,6.6,1.8)}{line("M14.4 20.5v-6.1h6.1")}{dot(19.7,19.7,1.8)}</>);
export const LogIn = glyph("sign-in", line("M10.7 3.6H16q4 0 4 4v8.8q0 4-4 4h-5.3M3 12h11.2m-4-4 4 4-4 4"));
export const LogOut = glyph("sign-out", line("M13.3 3.6H8q-4 0-4 4v8.8q0 4 4 4h5.3M9 12h12m-4-4 4 4-4 4"));
export const Send = glyph("send", line("m3.3 10.4 17.5-7.2-5.9 17.6-3.5-7.4-8.1-3ZM11.4 13.4l9.4-10.2"));
export const Languages = glyph("translation", line("M2.5 6h11M8 3v3m3 0Q10 13 3 16.5M5.2 9.6l5.2 5.6M12 20l4.6-11 4.6 11m-7.6-3h6"));
export const Globe = glyph("global", <>{circle(12,12,8.9)}<ellipse cx="12" cy="12" rx="3.8" ry="8.9" />{line("M3.3 12h17.4")}</>);
export const Wifi = glyph("connection", <>{line("M2.2 8.2q9.8-8 19.6 0M5.5 12q6.5-5.3 13 0M9 15.5q3-2.5 6 0")}{dot(12,19.2)}</>);
export const Cookie = glyph("cookie", <>{line("M20.8 12.1A8.8 8.8 0 1 1 12 3.2q-1.2 4.1 3.7 5.1-.1 4.5 5.1 3.8Z")}{dot(8,10,1.3)}{dot(11,16,1.6)}{dot(15,13.6,1.1)}{dot(18,5,1.35)}</>);
export const Eye = glyph("reveal", <>{line("M2.2 12q9.8-13.5 19.6 0-9.8 13.5-19.6 0Z")}{circle(12,12,3)}</>);
export const EyeOff = glyph("conceal", line("M4 4l16 16M10.2 5.7Q16.7 4.5 21.7 12l-2.5 3M6.6 7.8 2.3 12q5.6 8 13.1 5.6M9.2 11.7a3 3 0 0 0 3.1 3.1"));
export const Settings2 = glyph("preferences", <>{line("M3.4 7.5H11m6.7 0h2.9M3.4 16.5h3m6.5 0h7.7")}{circle(14.4,7.5,3.2)}{circle(9.6,16.5,3.2)}</>);
export const Sun = glyph("light", <>{circle(12,12,4.8)}{[0,45,90,135,180,225,270,315].map(deg=><g key={deg} transform={`rotate(${deg} 12 12)`}>{line("M12 2v1.7")}</g>)}</>);
export const Moon = glyph("night", <>{line("M11.2 3.4a8.7 8.7 0 1 0 9.4 9.6 7.3 7.3 0 0 1-9.4-9.6Z")}{dot(17.9,6.3,1.5)}</>);
export const Sparkles = glyph("enhance", <>{line("M9.5 4.7Q10 12 17 12.5q-7 .5-7.5 7.8Q9 13 2 12.5 9 12 9.5 4.7ZM18 2.7V8m-2.6-2.6h5.2")}{dot(18.6,18.4,1.65)}</>);
const shield = line("M12 3q3.7 2.4 8 2.8v4.9q-.1 6.7-8 10.3-7.9-3.6-8-10.3V5.8Q8.3 5.4 12 3Z");
export const ShieldAlert = glyph("security", <>{shield}{line("M12 8v4")}{dot(12,15.4,1.1)}</>);
export const ShieldCheck = glyph("verified", <>{shield}{line("m8.7 12 2.2 2.2 4.8-5.1")}</>);
export const Info = glyph("info", <>{circle(12,12,8.9)}{dot(12,8.1,1.35)}{line("M12 11.6v5")}</>);
export const AlertTriangle = glyph("warning", <>{line("M10 5q2-3.4 4 0l7 12q1.5 2.9-2.3 2.9H5.3Q1.5 19.9 3 17Z")}{line("M12 9v3.5")}{dot(12,16,1.2)}</>);
