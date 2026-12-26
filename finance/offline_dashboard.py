"""Legacy self-contained offline HTML renderer; never served by the portal."""
import json
from categories import SPENDING_GROUPS


HTML = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark"><meta name="referrer" content="no-referrer">
<title>Atlas | Financial Homebase</title>
<link rel="icon" href="data:,">
<style>
:root{color-scheme:dark;--bg:#0a1228;--bg2:#0e1a38;--panel:#131f3f;--panel2:#172447;--panel3:#1a2b55;--line:#22305a;--line2:#314273;--ink:#e8edf7;--muted:#93a1c1;--blue:#4c8dff;--blue2:#6aa5ff;--green:#3ecf8e;--amber:#f2b84b;--red:#ff6b6b;--purple:#9b59b6;--shadow:0 18px 55px #02071466;--radius:16px;--ease:cubic-bezier(.2,.8,.2,1)}
*{box-sizing:border-box}html{background:var(--bg)}body{margin:0;min-height:100vh;background:radial-gradient(900px 460px at 20% -10%,#2558bd66 0,transparent 65%),linear-gradient(180deg,#0e1a38 0,#0a1228 360px,#081126 100%);color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums}
button,input,select{font:inherit}button,select{cursor:pointer}a{color:var(--blue2);text-decoration:none}a:hover{text-decoration:underline;text-underline-offset:3px}::selection{background:#4c8dff55}.sankey-wrap{overflow-x:auto}.sankey{display:block;min-width:820px;width:100%;height:auto}.sankey text{font:12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:var(--ink)}details.card>summary{cursor:pointer;font-size:17px;font-weight:650;margin-bottom:12px}
.category-pick{background:none;border:0;padding:0;color:var(--blue2);text-align:left;text-decoration:underline;text-underline-offset:3px}.category-pick:hover{color:var(--ink)}[data-spend-category]{cursor:pointer}[data-spend-category]:focus-visible{outline:2px solid var(--blue2);outline-offset:3px}
.shell{max-width:1360px;margin:auto;padding:28px 28px 48px}.top{min-height:170px;margin:-28px calc(50% - 50vw) 0;padding:32px calc(28px + max(0px,(100vw - 1360px)/2)) 54px;display:flex;justify-content:space-between;gap:20px;align-items:flex-start;background:linear-gradient(135deg,#1c3f8f 0,#163577 34%,#0f2557 70%,#0a1228 100%);border-bottom:1px solid #28427a99;position:relative;overflow:hidden}.top:after{content:"";position:absolute;inset:auto -10% -45% -10%;height:70%;background:radial-gradient(ellipse at center,#4c8dff22 0,transparent 68%);pointer-events:none}.brand{font-size:12px;color:#b8c8f0;letter-spacing:.16em;text-transform:uppercase}.brand b{color:#fff}.hosted .top{min-height:0;padding-top:22px;padding-bottom:46px}.hosted .top .brand,.hosted .top .sub,.hosted .top .private{display:none}.hosted h1{font-size:30px;margin:0}h1{font-size:38px;margin:7px 0 0;letter-spacing:-.055em;line-height:1.05;font-weight:680}h2{font-size:18px;margin:0 0 16px;letter-spacing:-.015em}h3{font-size:14px;margin:18px 0 8px}.sub,.note{color:var(--muted)}.sub{margin:8px 0 0;font-size:15px}.note{font-size:12px;line-height:1.65}.pill{font-size:11px;border:1px solid #36518d;border-radius:999px;padding:6px 10px;white-space:nowrap;background:#13295a99;color:#cfe0ff}.private{color:#dce8ff}.top-right{text-align:right;display:grid;gap:8px;justify-items:end}.fresh-chip{font-size:12px;border-radius:999px;padding:7px 11px;border:1px solid #4163a9;background:#102858;color:#dbe8ff}.fresh-chip.stale{border-color:#8f6a24;background:#3a2a12;color:#ffe0a2}.fresh-chip.error{border-color:#8f3333;background:#3a151b;color:#ffd1d1}.banner{margin:-34px 0 18px;background:#101b36e6;border:1px solid #4f6730;border-left:3px solid var(--amber);padding:0;border-radius:14px;color:#d4c49d;font-size:12px;box-shadow:var(--shadow);position:relative}.banner summary{list-style:none;padding:11px 15px;font-size:12px;color:#f5d68b}.banner summary::-webkit-details-marker{display:none}.banner summary:after{content:"⌄";float:right;transition:transform .18s var(--ease)}.banner[open] summary:after{transform:rotate(180deg)}.banner div{padding:0 15px 13px}.tabs{display:flex;gap:8px;overflow-x:auto;margin:0 calc(50% - 50vw) 22px;padding-left:calc(28px + max(0px,(100vw - 1360px)/2));padding-right:calc(28px + max(0px,(100vw - 1360px)/2));position:sticky;top:0;background:linear-gradient(180deg,#0a1228f7,#0a1228e8);z-index:5;padding-top:10px;padding-bottom:10px;border-bottom:1px solid #20315f;backdrop-filter:blur(12px);scrollbar-width:none}.tabs::-webkit-scrollbar{display:none}.nw-trend-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap}.nw-trend-controls{display:flex;gap:10px;flex-wrap:wrap}.nw-trend{width:100%;height:auto;display:block;margin-top:14px;touch-action:pan-y}.nw-trend text{font-family:inherit;fill:var(--muted);font-size:11px}.nw-dash{display:inline-block;width:16px;border-top:2px dashed var(--muted);vertical-align:middle;margin-right:6px}.nw-solid{border-top-style:solid}.tab-link{display:inline-flex;align-items:center;gap:6px;background:#111d39;border:1px solid #22305a;color:var(--muted);padding:10px 15px;border-radius:999px;white-space:nowrap;text-decoration:none;transition:color .18s var(--ease),border-color .18s var(--ease),transform .18s var(--ease)}.tab-link:hover{color:var(--ink);border-color:#35528d;transform:translateY(-1px);text-decoration:none}.tab-link[hidden]{display:none}.tab{background:#111d39;border:1px solid #22305a;color:var(--muted);padding:10px 15px;border-radius:999px;white-space:nowrap;transition:background .18s var(--ease),border-color .18s var(--ease),color .18s var(--ease),transform .18s var(--ease)}.tab:hover{color:var(--ink);border-color:#35528d;transform:translateY(-1px)}.tab[aria-selected=true]{color:#fff;border-color:#4c8dff;background:linear-gradient(180deg,#2458bf,#173a87);box-shadow:0 8px 26px #0b2b7566}.tab .badge,#review-count{display:inline-flex;min-width:20px;height:20px;padding:0 6px;align-items:center;justify-content:center;border-radius:999px;background:#294171;color:#fff;font-size:11px;margin-left:5px}.view{display:none;animation:fadeUp .22s var(--ease)}.view.active{display:block}.view.secondary-active{display:block;margin-top:16px}@keyframes fadeUp{from{opacity:.3;transform:translateY(4px)}to{opacity:1;transform:none}}.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px}.card{background:linear-gradient(180deg,#172447,#121d3b);border:1px solid var(--line);border-radius:var(--radius);padding:20px;min-width:0;box-shadow:var(--shadow)}.metric{grid-column:span 3}.half{grid-column:span 6}.third{grid-column:span 4}.two-thirds{grid-column:span 8}.full{grid-column:1/-1}.label{color:var(--muted);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em}.value{font-size:36px;line-height:1.16;letter-spacing:-.055em;font-weight:680;margin:8px 0}.value.small{font-size:26px}.money-headline{font-size:40px;line-height:1.05;font-weight:690;letter-spacing:-.06em}.good{color:var(--green)}.warning{color:var(--amber)}.bad{color:var(--red)}.muted{color:var(--muted)}.accent{border-top:2px solid var(--blue)}.foot{margin-top:8px;color:var(--muted);font-size:12px}.row{display:flex;justify-content:space-between;gap:12px;align-items:center}.divider{border-top:1px solid var(--line);margin:16px 0}.progress{height:9px;border-radius:999px;background:#0c1530;overflow:hidden;margin:13px 0;border:1px solid #243661}.progress>span{display:block;height:100%;background:linear-gradient(90deg,var(--blue),var(--blue2));transition:width .22s var(--ease)}.bars{display:grid;gap:14px}.bar-label{display:flex;justify-content:space-between;gap:12px;margin-bottom:5px;font-size:12px}.track{height:8px;background:#0c1530;border-radius:999px;overflow:hidden;border:1px solid #243661}.fill{height:100%;border-radius:999px;background:var(--blue);transition:width .22s var(--ease),background .18s var(--ease)}.legend{display:flex;gap:14px;flex-wrap:wrap;margin:8px 0 16px;color:var(--muted);font-size:12px}.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}.chart{width:100%;height:auto;display:block;min-height:190px}.chart text{font-family:inherit;fill:var(--muted);font-size:11px}.chart-label{fill:var(--ink)!important;font-weight:600}.table-wrap{overflow:auto}table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px}th{text-align:left;font-weight:600;color:var(--muted);padding:11px 8px;border-bottom:1px solid var(--line);white-space:nowrap;background:#172447;position:sticky;top:0;z-index:1}td{padding:11px 8px;border-bottom:1px solid #22305a;vertical-align:top}tbody tr:hover td{background:#1b2a50}tr:last-child td{border-bottom:0}.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.controls{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:16px}select,input{background:#0c1530;color:var(--ink);border:1px solid #30416f;border-radius:10px;padding:9px 11px}select:focus,input:focus,button:focus-visible,summary:focus-visible{outline:2px solid var(--blue2);outline-offset:2px}input{max-width:100%;width:170px}.mini{display:grid;grid-template-columns:1fr 1fr;gap:12px}.mini .box{border:1px solid var(--line);border-radius:13px;padding:15px;background:#101b36}.mini .value{font-size:23px}.stack{display:flex;height:36px;border-radius:10px;overflow:hidden;margin:20px 0}.stack>span{min-width:0}.decision{padding:12px 0;border-bottom:1px solid var(--line)}.decision:last-child{border:0}.decision strong{display:block;font-size:13px}.decision .note{margin-top:3px}.tag{font-size:10px;color:#ffe1a8;border:1px solid #73591e;padding:3px 7px;border-radius:999px;white-space:nowrap;background:#33240e}.context{white-space:pre-wrap;font-size:12px;line-height:1.7;color:var(--muted)}.source-list{display:flex;gap:18px;flex-wrap:wrap;font-size:12px}.empty{padding:25px 10px;text-align:center;color:var(--muted);border:1px dashed var(--line2);border-radius:12px;background:#0c153055}.visual{background:radial-gradient(ellipse at top left,#1e3470 0,#172447 45%,#121d3b 100%)}.donut-layout{display:grid;grid-template-columns:minmax(180px,240px) minmax(0,1fr);align-items:center;gap:20px}.donut{width:100%;max-width:300px;display:block;margin:auto;filter:drop-shadow(0 10px 22px #0006)}.donut text{font-family:inherit;fill:var(--ink)}.chart-key{display:grid;gap:10px}.key-row{display:grid;grid-template-columns:12px 1fr auto;gap:9px;font-size:12px;align-items:center}.key-row .dot{margin:0}.key-row small{display:block;color:var(--muted);font-size:10px}.flow-chart{width:100%;height:auto;display:block;max-height:390px}.flow-chart text{font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;fill:var(--ink)}.liquidity-row{padding:12px 0;border-bottom:1px solid var(--line)}.liquidity-row:last-child{border:0}.scenario-controls{display:flex;gap:20px;flex-wrap:wrap;margin:18px 0}.scenario-controls label{display:grid;gap:7px;font-size:12px;color:var(--muted)}.scenario-controls input{width:200px}.scenario-controls button{align-self:end;padding:9px 13px;background:var(--panel3);color:var(--ink);border:1px solid var(--line2);border-radius:10px}.chart-error{color:var(--amber);font-size:12px;margin:10px 0}.vis-label{font-size:11px;color:var(--muted)}.chart-tooltip{position:fixed;z-index:100;background:#071022;border:1px solid #52699c;border-radius:12px;box-shadow:0 16px 45px #0009;padding:12px 14px;pointer-events:none;max-width:min(330px,calc(100vw - 16px));font-size:12px}.chart-tooltip[hidden]{display:none}.tooltip-title{font-weight:650;margin-bottom:8px}.tooltip-row{display:flex;justify-content:space-between;gap:18px;margin-top:5px}.tooltip-row span:first-child{color:var(--muted)}.tooltip-row span:last-child{font-variant-numeric:tabular-nums;text-align:right}[data-tip]{cursor:crosshair}[data-tip]:focus{outline:2px solid var(--blue);outline-offset:3px}.control-lead{display:grid;grid-template-columns:1fr 1fr;gap:24px}.cash-lines{display:grid;gap:10px}.cash-line{display:flex;justify-content:space-between;gap:14px;font-size:12px;border-bottom:1px solid var(--line);padding-bottom:8px}.cash-line strong{font-variant-numeric:tabular-nums;text-align:right}.input-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:16px 0}.input-grid label{display:grid;gap:7px;color:var(--muted);font-size:12px}.input-grid input{width:100%}.action{color:#dbe8ff;background:#13295a;border:1px solid #31518d;border-radius:999px;padding:8px 12px;font-size:12px;transition:background .18s var(--ease),border-color .18s var(--ease),transform .18s var(--ease)}.action:hover{border-color:var(--blue2);background:#183674;transform:translateY(-1px);text-decoration:none}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.event-list{display:grid;gap:0}.event{display:grid;grid-template-columns:88px 1fr;gap:12px;padding:13px 0;border-bottom:1px solid var(--line)}.event:last-child{border:0}.event time{font-size:12px;color:var(--muted)}.event strong{font-size:13px}.event .note{margin-top:3px}.event-kind{font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--purple)}.event-kind.espp_purchase{color:var(--amber)}.event-kind.cash_received{color:var(--green)}.fund-visual{height:16px;border-radius:999px;display:flex;overflow:hidden;background:#0c1530;margin:12px 0;border:1px solid #243661}.fund-visual>span{display:block;height:100%}.fund-visual.unknown{background:repeating-linear-gradient(135deg,#121d35,#121d35 8px,#1e2d51 8px,#1e2d51 16px)}summary{cursor:pointer;color:var(--ink);font-size:13px;font-weight:650}details[open]>summary{margin-bottom:16px}.detail-grid{margin-top:16px}.data-strip{display:flex;gap:10px 20px;flex-wrap:wrap;font-size:11px;color:var(--muted)}.data-strip span{border-left:2px solid var(--line2);padding-left:10px}
/* Spending planner */.planner{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1.08fr) minmax(390px,.92fr);gap:16px}.planner-controls{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:10px;align-items:center}.filter-field{display:grid;gap:3px;background:#101b36;border:1px solid #22305a;border-radius:14px;padding:8px 10px}.filter-field label{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:700}.filter-field select{width:100%;border:0;background:transparent;padding:0;color:var(--ink);font-weight:650}.segmented{display:inline-flex;padding:4px;background:#0c1530;border:1px solid #30416f;border-radius:999px;gap:3px}.segmented button{border:0;border-radius:999px;background:transparent;color:var(--muted);padding:7px 12px}.segmented button[aria-pressed=true]{background:#2458bf;color:#fff}
.toggle-btn{border:1px solid #30416f;border-radius:999px;background:#0c1530;color:var(--muted);padding:9px 14px}.toggle-btn[aria-pressed=true]{background:#2458bf;border-color:#2458bf;color:#fff}.planner-summary,.planner-detail{display:grid;gap:16px;min-width:0}#upcoming{grid-column:1/-1}#upcoming .upcoming-list{grid-template-columns:repeat(auto-fill,minmax(320px,1fr))}#upcoming .upcoming-item{grid-template-columns:64px minmax(0,1fr);align-items:start}.upcoming-body{min-width:0}.upcoming-body strong{display:block;line-height:1.3}.upcoming-body .tag{display:inline-block;margin-top:7px;white-space:normal}.top-merchants{margin-top:18px;padding-top:14px;border-top:1px solid var(--line)}.top-merchants h3{margin:0 0 6px}.merchant-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:12px;align-items:baseline;padding:7px 0;border-bottom:1px solid #22305a;font-size:13px}.merchant-row:last-child{border-bottom:0}.merchant-row span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.merchant-row .note{font-size:11px}.merchant-row strong{font-variant-numeric:tabular-nums}.delta-line{font-size:14px}.spend-bars-shell{position:relative}.chart-table-toggle{margin-top:8px}.spend-table{margin-top:10px}.category-list{display:grid;gap:8px}.cat-row{width:100%;display:grid;grid-template-columns:12px 1fr auto 18px;gap:10px;align-items:center;text-align:left;background:#101b36;border:1px solid #22305a;border-radius:13px;padding:10px;color:var(--ink);transition:transform .18s var(--ease),border-color .18s var(--ease),background .18s var(--ease)}.cat-row:hover,.cat-row[aria-selected=true]{border-color:#4c8dff;background:#162957;transform:translateY(-1px)}.cat-row .cat-meta{display:block;color:var(--muted);font-size:11px}.chev{color:var(--muted);font-size:20px}.donut-center{cursor:pointer}.donut-layout>div{min-width:0}.drill .table-wrap{max-width:100%}.drill{margin-bottom:12px;border-bottom:1px solid var(--line);padding-bottom:12px}.tx-card-list{display:none}.tx-card{display:grid;grid-template-columns:1fr auto;gap:4px 10px;padding:10px 0;border-bottom:1px solid var(--line)}.tx-card:last-child{border-bottom:0}.show-all-cats{margin-top:10px}.drill[hidden],.spend-table[hidden]{display:none}.avg-row{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;margin:10px 0}.avg-track{grid-column:1/-1;height:10px;border-radius:999px;background:#0c1530;border:1px solid #243661;overflow:hidden}.avg-fill{height:100%;border-radius:999px}.spend-bars-legend{display:flex;gap:12px;flex-wrap:wrap;margin-top:10px;color:var(--muted);font-size:12px}.spend-empty #spend-donut{min-height:90px}.upcoming-list{display:grid;gap:8px}.upcoming-item{display:grid;grid-template-columns:64px 1fr auto;gap:10px;align-items:center;padding:10px;border:1px solid #22305a;border-radius:13px;background:#101b36}.date-chip{border:1px solid #36518d;border-radius:11px;padding:5px 7px;text-align:center;color:#dbe8ff;background:#13295a;font-size:11px}.subpanel{margin-top:16px}.tab-extra{display:none}.tab-extra.active{display:block}footer{display:flex;justify-content:space-between;gap:16px;border-top:1px solid var(--line);padding-top:20px;margin-top:30px;font-size:11px;color:var(--muted);flex-wrap:wrap}code{background:#0c1530;border:1px solid var(--line);border-radius:6px;padding:3px 6px;font-size:11px}

/* Interactive chart hover/focus affordances */
svg [data-tip],.fill[data-tip],.fund-visual span[data-tip]{transition:opacity .18s var(--ease),filter .18s var(--ease),transform .18s var(--ease);transform-box:fill-box}
.chart rect[data-tip],.chart circle[data-tip]{transform-origin:bottom center}.chart polyline[data-tip]{transform-origin:center}.chart [data-tip].is-hover{filter:brightness(1.18);transform:scale(1.05)}.chart [data-tip].is-dim{opacity:.52!important}
.flow-chart [data-tip].is-hover{filter:brightness(1.18);transform:scale(1.025)}.flow-chart [data-tip].is-dim{opacity:.5!important}
.donut path[data-tip]{transform-origin:center}.donut path[data-tip].is-hover{filter:brightness(1.2);transform:translate(var(--hover-x,0),var(--hover-y,0))}.donut path[data-tip].is-dim{opacity:.38!important}
.yoy-list{display:grid;gap:4px;margin-top:12px}.yoy-row{display:grid;grid-template-columns:minmax(120px,190px) minmax(0,1fr) 92px;gap:12px;align-items:center;padding:6px 0;border-bottom:1px solid #22305a}.yoy-row:last-child{border-bottom:0}.yoy-row[hidden]{display:none}.yoy-bars{display:grid;gap:3px}.yoy-bar{height:9px;border-radius:4px;border:0;padding:0;cursor:pointer;min-width:2px}.yoy-bar:hover{filter:brightness(1.25)}.yoy-change{text-align:right;font-variant-numeric:tabular-nums;font-weight:650}.yoy-up{color:#ff7b72}.yoy-down{color:#3fb950}.yoy-row .category-pick{text-align:left}.yoy-toggle{display:flex;align-items:center;gap:7px;background:none;border:0;padding:0;color:var(--ink);font-weight:650;text-align:left;cursor:pointer}.yoy-toggle .dot{width:9px;height:9px;border-radius:3px;flex:none}.yoy-chev{color:var(--muted);transition:transform .15s}.yoy-toggle[aria-expanded=true] .yoy-chev{transform:rotate(90deg)}.yoy-count{color:var(--muted);font-size:11px;font-weight:500}.yoy-child{padding-left:22px;border-bottom-style:dashed}.yoy-child .category-pick{font-size:13px}[data-spend-group]{cursor:pointer}@media(max-width:650px){.yoy-row{grid-template-columns:110px minmax(0,1fr) 74px;gap:8px}}.budget-sankey text{paint-order:stroke;stroke:#101a38;stroke-width:4px;stroke-linejoin:round}.budget-sankey .amt{fill:var(--muted);font-size:11px}#budget-card .row{flex-wrap:wrap;gap:10px}.sankey [data-tip].is-hover{filter:brightness(1.25);opacity:.82!important}.sankey [data-tip].is-dim{opacity:.16!important}
.fill[data-tip].is-hover,.fund-visual span[data-tip].is-hover{filter:brightness(1.18);transform:scaleX(1.045);transform-origin:left center}.bars .fill[data-tip].is-dim,.fund-visual span[data-tip].is-dim{opacity:.55!important}
@media(prefers-reduced-motion:reduce){svg [data-tip].is-hover,.fill[data-tip].is-hover,.fund-visual span[data-tip].is-hover{transform:none!important}}
@media(max-width:650px){.tx-table{display:none}.tx-card-list{display:grid}.donut{max-width:240px}.planner-controls{grid-template-columns:1fr 1fr}.planner-controls.card{padding:10px}.planner-controls .segmented,.planner-controls .action,.planner-controls>label{display:none}.filter-field select{font-size:13px}.top{margin:-20px calc(50% - 50vw) 0;padding-left:16px;padding-right:16px}.tabs{margin-left:calc(50% - 50vw);margin-right:calc(50% - 50vw);padding-left:16px;padding-right:16px}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}@media(max-width:1000px){.planner{grid-template-columns:1fr}.metric{grid-column:span 6}.half,.third,.two-thirds{grid-column:1/-1}.shell{padding:20px 16px}.top{padding-top:26px;padding-bottom:50px}.value{font-size:31px}.money-headline{font-size:36px}}@media(max-width:650px){.top{align-items:flex-start}.top-right{align-items:start;text-align:left;justify-items:start}.top-right .note{display:none}h1{font-size:29px}.grid{gap:12px}.card{padding:16px;border-radius:14px}.metric .value{font-size:25px}.tab{padding:10px 13px}.mini{grid-template-columns:1fr}.donut-layout{grid-template-columns:1fr}.donut{max-width:230px}.flow-chart{min-width:580px}.flow-wrap{overflow-x:auto}.scenario-controls{gap:12px}.control-lead,.input-grid{grid-template-columns:1fr}.event{grid-template-columns:76px 1fr}.control-lead{gap:18px}.event .tag{white-space:normal}.upcoming-item{grid-template-columns:58px 1fr}.upcoming-item .tag{grid-column:2}.planner-controls select{width:100%}}@media(max-width:420px){.metric{grid-column:1/-1}.shell{padding-left:12px;padding-right:12px}.top{padding-left:12px;padding-right:12px}.tabs{padding-left:12px;padding-right:12px}.card{padding:14px}.cat-row{grid-template-columns:10px 1fr auto 14px}.money-headline{font-size:34px}}

.connections-header{margin-bottom:14px;align-items:flex-start}.action.primary{background:linear-gradient(180deg,#4c8dff,#2458bf);border-color:#6aa5ff;color:#fff;font-weight:650}.plaid-disclosure{margin-top:12px;border:1px solid var(--line);border-radius:13px;background:#101b36;padding:0}.plaid-disclosure summary{padding:10px 12px;list-style:none}.plaid-disclosure summary::-webkit-details-marker{display:none}.plaid-disclosure[open] summary{border-bottom:1px solid var(--line)}.plaid-disclosure .disclosure-body{padding:12px}
.edit-link{color:#dbe8ff;background:#173a87;border:1px solid #4c8dff;border-radius:999px;padding:3px 8px;font-size:11px;white-space:nowrap;text-decoration:none}.edit-link:hover,.edit-link:focus{background:#2458bf;text-decoration:none}.tx-table .edit-link,.tx-card .edit-link{opacity:0;transition:opacity .16s var(--ease)}tr:hover .edit-link,tr:focus-within .edit-link,.tx-card:hover .edit-link,.tx-card:focus-within .edit-link{opacity:1}.hosted-edit-row{margin-top:10px}
@media(max-width:650px){.tx-table .edit-link,.tx-card .edit-link{opacity:1}}
.hide-values input[type=number]{-webkit-text-security:disc}
/* Final layout polish */
#spend-category-card .donut-layout{align-items:start;grid-template-columns:minmax(260px,300px) minmax(0,1fr)}#spend-category-card .donut-layout.drilling{grid-template-columns:minmax(0,1fr)}#spend-category-card .donut-layout.drilling .donut{display:none}
#spend-category-card #spend-donut{max-width:280px;align-self:start;position:sticky;top:76px;margin:0 auto}
#history-flows{overflow:visible;max-width:100%}#history-flows>.grid{max-width:100%;overflow:visible}.flow-wrap,.sankey-wrap{max-width:100%}
#live-refresh{margin:10px 0 0;display:flex;gap:10px;align-items:center;flex-wrap:wrap}#live-refresh[hidden]{display:none}
@media(max-width:650px){#spend-category-card .donut-layout{grid-template-columns:1fr}#spend-category-card #spend-donut{position:relative;top:auto;max-width:240px;margin:0 auto}.filter-field select{font-size:12px;min-width:0}.filter-field{min-width:0;padding:8px}.flow-chart{min-width:0}.sankey{min-width:720px}#live-refresh{font-size:11px;line-height:1.25;margin-top:8px}#live-refresh .note{display:none}}

@media(max-width:650px){main,.view,.card,.table-wrap{min-width:0;max-width:100%}.card{overflow:hidden}.table-wrap{overflow-x:auto;overflow-y:hidden;contain:inline-size}.table-wrap table{width:max-content;max-width:none}.tabs{overflow-x:auto}}
.tab .ti,.tab-link .ti{display:none}.tabs .tab-settings{display:none}.budget-mobile{display:none}.m-fold-head{display:none}.m-hide{display:none}.connections-header .action{white-space:nowrap}
@media(max-width:650px){.top,#data-banner{display:none}.shell{padding-top:14px;padding-bottom:96px}.standalone .shell{padding-bottom:116px}
.tabs{position:fixed;left:0;right:0;bottom:0;top:auto;z-index:30;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:0;margin:0;padding:4px 4px 8px;background:#0a1228f5;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-top:1px solid #22305a;overflow:visible}
.standalone .tabs{padding-bottom:26px}
.tabs .tab,.tabs .tab-link{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-width:0;padding:7px 0 5px;border:0;border-radius:12px;background:none;box-shadow:none;font-size:10.5px;color:var(--muted);transform:none}
.tabs .tab[aria-selected=true]{color:#fff;background:#173a8780}
.tabs .ti{display:block;width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.tabs #tab-connections,.tabs #tab-transactions{display:none}.tabs .tab-settings:not([hidden]){display:flex}
#review-count{position:absolute;top:2px;left:calc(50% + 6px);min-width:16px;height:16px;padding:0 4px;margin:0;font-size:9.5px}#review-count:empty{display:none}
.m-fold-head{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;margin:0;padding:0;border:0;background:none;color:var(--ink);font-size:15px;font-weight:650;text-align:left}
.m-fold-head::after{content:"›";color:var(--muted);font-size:20px;line-height:1;transition:transform .15s}.m-fold.m-open>.m-fold-head{margin-bottom:12px}.m-fold.m-open>.m-fold-head::after{transform:rotate(90deg)}
.view .card p.note:not(#travel-control-period),.view .card p.context,.view>p.note,.view .card>span.note:last-child{display:none}.m-fold:not(.m-open){padding:14px 16px;min-height:0}.m-fold:not(.m-open)>:not(.m-fold-head){display:none!important}
.table-wrap{overflow:visible;contain:none}.table-wrap table{width:100%;max-width:100%}.table-wrap thead{display:none}
.table-wrap table,.table-wrap tbody,.table-wrap tfoot,.table-wrap tr,.table-wrap td{display:block}
.table-wrap tr{padding:9px 0;border-bottom:1px solid #1f2b4d}.table-wrap tr:last-child{border-bottom:0}
.table-wrap td{display:flex;justify-content:space-between;gap:14px;padding:2px 0;border:0;text-align:right;white-space:normal;overflow-wrap:anywhere;min-width:0}
.table-wrap td::before{content:attr(data-label);color:var(--muted);text-align:left;flex:0 0 auto;max-width:48%}
.table-wrap td:first-child{text-align:left;font-weight:650}.table-wrap td:first-child::before{display:none}.table-wrap td:empty{display:none}
.m-hide{display:flex;align-items:center;justify-content:center;position:fixed;right:14px;bottom:84px;z-index:31;width:44px;height:44px;border-radius:50%;border:1px solid #31518d;background:#13295aee;color:#dbe8ff;box-shadow:0 6px 20px #0008}
.standalone .m-hide{bottom:102px}.m-hide .ti{display:block;width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round}
.m-hide .slash{display:none}.m-hide[aria-checked=true]{color:#e3b341;border-color:#6b5420;background:#3a2a0cee}.m-hide[aria-checked=true] .slash{display:block}
#budget-card .sankey-wrap,#budget-cats{display:none}.budget-mobile{display:block}#budget-card .row{flex-wrap:wrap}}
.budget-list,.budget-list ul{list-style:none;margin:0;padding:0}.budget-list ul{margin-left:12px;padding-left:10px;border-left:1px solid #22305a}
.budget-list li{margin:2px 0}.budget-list summary{list-style:none;cursor:pointer}.budget-list summary::-webkit-details-marker{display:none}
.bl-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;padding:8px 0}.bl-name{display:flex;align-items:center;gap:7px;font-weight:600;min-width:0}
.bl-name i{flex:0 0 9px;height:9px;border-radius:3px}.bl-amt{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}.bl-amt small{margin-left:6px;color:var(--muted)}
.bl-bar{grid-column:1/-1;height:5px;border-radius:3px;background:#16213d;overflow:hidden}.bl-bar b{display:block;height:100%;border-radius:3px;opacity:.85}
.budget-list summary .bl-name::after{content:"›";margin-left:4px;color:var(--muted);transition:transform .15s}.budget-list details[open]>summary .bl-name::after{transform:rotate(90deg)}
.bl-add{padding:2px 0 6px;color:#7ee787;font-size:13px}.bl-total .bl-name{font-size:16px}.bl-head .note{margin:0 0 8px}
.m-label,#accounts-card,.m-flows-link{display:none}
#activity-history-scope{grid-column:1/-1;white-space:normal;margin:0}
@media(max-width:650px){.tabs .d-label,.tabs #tab-flows,#overview .grid>.card.metric,.card.m-skip{display:none}.tabs .m-label{display:inline}details.m-skip,footer{display:none}
#payroll .grid{grid-template-columns:1fr 1fr}#payroll .grid>.card{grid-column:1/-1}#payroll .grid>.card.metric{grid-column:auto;padding:12px 14px}#payroll .card.metric .value{font-size:22px}
.view .card.metric .foot,.view .card .note:not(#travel-control-period):not(.warning),.view .card .context,.view .card .legend,.nw-legend,.view .card .source,.view .card small.note{display:none}
#accounts-card{display:block;padding:6px 14px 14px}
.acct-group{border-bottom:1px solid var(--line,#1d2742)}.acct-group:last-child{border-bottom:0}
.acct-group summary{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 0;cursor:pointer;list-style:none;font-weight:700;font-size:15px}
.acct-group summary::-webkit-details-marker{display:none}.acct-group summary span::before{content:"▸";display:inline-block;width:16px;color:#8b98b8;transition:transform .15s}.acct-group[open] summary span::before{transform:rotate(90deg)}
.acct-group ul{list-style:none;margin:0 0 8px;padding:0}.acct-group li{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:9px 0 9px 16px;border-top:1px solid #ffffff0d}
.acct-name{display:grid;min-width:0}.acct-name>span{font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.acct-name small{font-size:12px;color:#8b98b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.acct-name em{font-style:normal}.acct-name em.warn{color:#f5c26b}
.acct-group b{flex:none;font-variant-numeric:tabular-nums}.acct-group b.neg{color:#ff9b9b}
.acct-actions:not(:empty){padding-top:12px}.acct-actions .action{display:block;text-align:center;padding:12px}
.m-flows-link{display:flex;grid-column:1/-1;justify-content:space-between;align-items:center;width:100%;margin-top:4px;padding:14px 16px;border-radius:12px;border:1px solid var(--line,#1d2742);background:var(--panel,#0f1629);color:inherit;font:inherit;font-weight:600}.m-flows-link span:last-child{color:#8b98b8;font-weight:500}}
.inbox-item{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:56px;padding:14px 4px;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none;font-size:14px}
.inbox-item:last-child{border-bottom:0}.inbox-item:hover,.inbox-item:focus-visible{background:#1b2a50;text-decoration:none}.inbox-item>span:last-child{color:var(--muted)}
.hosted .tabs #tab-connections{display:none}.hosted .tabs .tab-settings:not([hidden]){display:flex}
#review-count:empty{display:none}
@media(max-width:650px){#cash-headroom-note{display:block!important;color:var(--amber);font-size:12px;line-height:1.5}.review-coverage{box-shadow:none;background:#101b36}#spend-bars text{font-size:12px}}
</style></head><body>
<div class="shell">
<header class="top"><div><div class="brand"><b>ATLAS</b> / FINANCE</div><h1>Financial homebase</h1><p class="sub">Your money, cash flow, and next decisions in one place.</p></div>
<div class="top-right"><span class="pill private">Private dashboard</span><button type="button" class="fresh-chip" id="freshness-chip">Snapshot</button><div class="note" id="asof"></div></div></header>
<details class="banner" id="data-banner"><summary>Provisional data and caveats</summary><div>Dated, provisional records &mdash; not live balances. Missing assets, taxes and pending activity are not a completed audit. Browser controls are scratchpads, not saved financial decisions.<div class="controls" id="live-refresh" hidden><label><input type="checkbox" id="dashboard-auto" checked style="width:auto"> Auto-reload saved updates</label><span class="note">Pauses while a scratchpad input has focus; turn off to keep temporary scenarios.</span></div></div></details>
<nav class="tabs" role="tablist" aria-label="Dashboard sections">
<button class="tab" role="tab" aria-selected="true" aria-controls="spending" id="tab-spending" data-view="spending"><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/></svg>Spending</button>
<button class="tab" role="tab" aria-selected="false" aria-controls="overview" id="tab-net-worth" data-view="overview"><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5 12 4l9 5.5M5 10v8M9.7 10v8M14.3 10v8M19 10v8M3 20h18"/></svg><span class="d-label">Net worth</span><span class="m-label">Accounts</span></button>
<button class="tab" role="tab" aria-selected="false" aria-controls="planning" id="tab-plan" data-view="planning"><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".6"/></svg>Plan</button>
<button class="tab" role="tab" aria-selected="false" aria-controls="history-flows" id="tab-flows" data-view="history-flows"><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h5c5 0 5 12 10 12h3M3 18h5c2.5 0 3.5-3 4.5-6M15.5 6H21"/></svg>Flows</button>
<button class="tab" role="tab" aria-selected="false" aria-controls="connections" id="tab-connections" data-view="connections">Connections</button>
<button class="tab" role="tab" aria-selected="false" aria-controls="review" id="tab-review" data-view="review"><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>Review <span id="review-count"></span></button><a class="tab-link" id="tab-transactions" href="/finance/transactions" target="_top" rel="noopener" hidden>Transactions <span aria-hidden="true">↗</span></a><a class="tab-link tab-settings" id="tab-settings" href="/finance/connections" target="_top" hidden><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>Settings</a>
</nav>
<button type="button" class="m-hide" id="m-hide" role="switch" aria-checked="false" aria-label="Hide values"><svg class="ti" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M4 4l16 16"/></svg></button><span id="tab-overview" hidden></span><span id="tab-history-flows" hidden></span><span id="tab-payroll" hidden></span><span id="tab-portfolio" hidden></span><span id="tab-planning" hidden></span>
<main>
<section class="view" role="tabpanel" aria-labelledby="tab-connections" id="connections">
<div class="row connections-header"><div><h2>Connections</h2><p class="note">Institution sync status, mapped coverage, and raw connection snapshots.</p></div><span id="connection-add"></span></div>
<div class="controls"><button type="button" class="action" id="plaid-reload">Reload saved data</button><label><input type="checkbox" id="plaid-auto" checked style="width:auto"> Reload this tab every minute</label></div>
<p class="note">Read-only Plaid snapshots, not streaming bank balances. Run <code>python3 finance/plaid_sync.py watch</code> for Sandbox or <code>python3 finance/plaid_sync.py --environment production watch</code> for real accounts. Reloading this page does not call Plaid. The importer must be running to fetch changes.</p>
<p class="note">Only explicitly mapped Production accounts feed the main dashboard. Raw connections below can overlap; do not add their balances together. Sandbox data never enters the main totals. Available balance is not a spending budget; holdings are already part of account balances.</p>
<details class="card" id="live-coverage"><summary>Canonical account coverage and sync limitations</summary><div id="live-coverage-table" class="table-wrap"></div><div id="live-warnings" class="context"></div></details>
<div id="plaid-connections" class="grid"></div></section>
<section class="view" role="tabpanel" aria-labelledby="tab-net-worth" id="overview"><div class="grid">
<article class="card metric accent"><div class="label">Provisional tracked net worth</div><div class="value" id="nw"></div><div class="foot" id="nw-note"></div></article>
<article class="card metric"><div class="label">Cash before upcoming bills</div><div class="value" id="cash"></div><div class="foot">Not a verified emergency reserve</div></article>
<article class="card metric"><div class="label">Retirement accounts</div><div class="value" id="retirement"></div><div class="foot">Long-term wealth, not ordinary spending cash</div></article>
<article class="card metric"><div class="label">Current paycheck cash / month</div><div class="value" id="current-pay"></div><div class="foot">Current-check equivalent; caps and bonuses vary</div></article>
<article class="card full visual" id="nw-trend-card"><div class="nw-trend-head"><div><div class="label" id="nw-trend-label">Net worth</div><div class="money-headline" id="nw-trend-value"></div><div class="delta-line" id="nw-trend-change"></div></div><div class="nw-trend-controls"><div class="segmented" role="group" aria-label="Trend measure"><button type="button" data-nw-mode="nw" aria-pressed="true">Net worth</button><button type="button" data-nw-mode="cash" aria-pressed="false">Cash &minus; cards</button></div><div class="segmented" role="group" aria-label="Trend range"><button type="button" data-nw-range="90" aria-pressed="false">3M</button><button type="button" data-nw-range="182" aria-pressed="false">6M</button><button type="button" data-nw-range="365" aria-pressed="true">1Y</button><button type="button" data-nw-range="0" aria-pressed="false">All</button></div></div></div><svg id="nw-trend" class="nw-trend" viewBox="0 0 900 260" role="img" aria-label="Net worth over time"></svg><div class="spend-bars-legend nw-legend"><span><i class="nw-dash nw-solid"></i>Recorded daily by Atlas</span><span id="nw-legend-est"><i class="nw-dash"></i><span id="nw-legend-est-text">Estimated from transactions</span></span><span><i class="dot" style="background:var(--amber)"></i>Manual snapshot</span></div><p class="note" id="nw-trend-note"></p></article>
<article class="card full" id="accounts-card"><div id="accounts-list" class="acct-groups"></div><div class="acct-actions" id="accounts-actions"></div></article>
<article class="card full visual"><div class="row"><h2>What can I spend?</h2><span class="pill" id="cash-readiness-status"></span></div><div class="control-lead">
<div><div class="label">Provisional cash headroom</div><div class="value warning" id="cash-headroom"></div><p class="note" id="cash-headroom-note"></p><div class="actions"><button type="button" class="action" data-jump="planning">Review cash / travel plan</button><button type="button" class="action" data-jump="review">Open review queue</button></div></div>
<div class="cash-lines" id="cash-readiness-lines"></div></div>
<p class="note">Cash minus non-travel bills, additional taxes, emergency reserve target and travel holdback. Travel holdback is the greater of funded travel cash or unpaid bookings, not their sum. All amounts must be non-overlapping and use the same captured cash scope. Dated headroom is not live spending clearance.</p>
<details id="cash-scenario-details"><summary>Try a temporary cash-headroom scenario</summary><p class="note">Blank means unknown; enter 0 explicitly when appropriate. These estimates do not change your recorded plan, approve a reserve, or move money.</p><div class="input-grid">
<label for="draft-cash">Cash held ($)<input id="draft-cash" type="number" min="0" step="0.01" placeholder="Not set" inputmode="decimal"></label>
<label for="draft-bills">Non-travel bills ($)<input id="draft-bills" type="number" min="0" step="0.01" placeholder="Not set" inputmode="decimal"></label>
<label for="draft-taxes">Additional tax holdback ($)<input id="draft-taxes" type="number" min="0" step="0.01" placeholder="Not set" inputmode="decimal"></label>
<label for="draft-reserve">Emergency reserve target ($)<input id="draft-reserve" type="number" min="0" step="0.01" placeholder="Not set" inputmode="decimal"></label>
<label for="draft-travel">Funded travel cash ($)<input id="draft-travel" type="number" min="0" step="0.01" placeholder="Not set" inputmode="decimal"></label>
<label for="draft-bookings">Unpaid travel bookings ($)<input id="draft-bookings" type="number" min="0" step="0.01" placeholder="Not set" inputmode="decimal"></label>
</div><div class="row"><div class="note" id="draft-cash-result" role="status" aria-live="polite"></div><button type="button" class="action" id="cash-scenario-reset">Reset to recorded inputs</button></div></details>
<details><summary>Upcoming bill references &mdash; not a complete bill budget</summary><p class="note" id="bill-watch-note"></p><div class="table-wrap" id="bill-watch-table"></div></details></article>
<article class="card half"><h2>Travel: allowance vs funded cash</h2><div class="row"><div class="label">Annual allowance</div><strong id="travel-control-annual"></strong></div><div class="fund-visual unknown" id="travel-control-bar" role="img" aria-label="Travel budget usage is not yet reconciled"></div><p class="note" id="travel-control-period"></p><div class="cash-lines" id="travel-control-lines"></div><p class="note" id="travel-control-note"></p><div class="actions"><button type="button" class="action" data-jump="planning">See seasonal allocations</button></div></article>
<article class="card half"><div class="row"><h2>Stock events, not cash promises</h2><button type="button" class="action" data-jump="payroll">RSU detail</button></div><p class="note" id="stock-calendar-note"></p><div class="event-list" id="stock-calendar"></div><details><summary>Full recorded calendar</summary><div class="table-wrap" id="stock-calendar-table"></div></details><p class="note">Purchase / vest &rarr; sale &rarr; settlement / cash receipt &rarr; allocation. No automatic sale, tax estimate or travel funding is implied.</p></article>
<article class="card full visual"><h2>Spending vs investment inflows &mdash; beyond checking</h2><p class="note" id="investment-periods"></p><svg id="investment-flow-chart" class="chart" viewBox="0 0 1000 230" role="img" aria-label="Monthly spending compared with employee and employer contributions, ESPP and RSU deliveries before sales"></svg><div class="legend" id="investment-legend"></div><div class="mini">
<div class="box"><div class="label">Retirement + HSA / month</div><div class="value small good" id="long-term-investing"></div><div class="note">Employee contributions + employer 401(k); current-check equivalent. Employer HSA is recorded YTD below.</div></div>
<div class="box"><div class="label">Net retained investing / month</div><div class="value small warning">Not yet reconciled</div><div class="note">ESPP/RSU sales may fund spending. Contributions and vests are not all savings.</div></div></div>
<p class="note">This is not a savings rate or a balanced monthly budget: spending/RSUs are historical averages; payroll contributions reflect one current stub, near the 401(k) cap. Withdrawals, sales, tax settlement, and outside-payroll investing are not fully reconciled. These are contribution flows, not investment returns.</p>
<details><summary>Recorded year-to-date channels, including employer money</summary><p class="note" id="investment-ytd-note"></p><div class="table-wrap" id="investment-ytd-table"></div></details></article>
<article class="card half"><h2>Wealth milestone</h2><div class="row"><div class="value" id="goal"></div><span class="pill" id="goal-age"></span></div><div class="progress"><span id="goal-progress"></span></div><div class="row note"><span id="goal-percent"></span><span id="goal-gap"></span></div><p class="note">Progress, not a forecast. Taxes, future stock values, job timing and a spending plan still need calibration.</p></article>
<article class="card half"><h2>RSUs still on the calendar</h2><div class="value small" id="rsu-upcoming-shares"></div><div class="note" id="rsu-upcoming-window"></div><div class="value small" id="rsu-upcoming-value"></div><div class="note" id="rsu-next-vest"></div><p class="note">Scheduled, unvested awards are not included in current net worth. See Pay &amp; funding for the schedule and dated price assumption.</p></article>
<article class="card full"><details id="wealth-details"><summary>Wealth distribution and accessibility</summary><div class="grid detail-grid">
<div class="card half visual"><h2>Where the assets sit</h2><div class="donut-layout"><svg id="asset-ring" class="donut" viewBox="0 0 240 240" role="img" aria-label="Allocation of tracked assets"></svg><div id="asset-bars" class="chart-key"></div></div><div class="foot">Gross tracked assets, before liabilities. Cash inside brokerages stays in the taxable bucket here; it is not counted twice.</div></div>
<div class="card half visual"><h2>How accessible is that wealth?</h2><div id="liquidity-chart"></div><p class="note">These groups partition the tracked assets. Only the cash layer is already cash, and upcoming bills are not subtracted.</p></div>
</div></details></article>
<article class="card full visual"><details id="pay-flow-details"><summary>How one paycheck is routed</summary><div class="flow-wrap"><svg id="overview-pay-flow" class="flow-chart" viewBox="0 0 1000 370" role="img" aria-label="Gross paycheck routing to cash, investments, taxes and benefits"></svg></div><p class="note">This pay period, not an annual forecast. Employer match is additional retirement wealth outside this gross-pay flow. ESPP sales may later move part of the investment allocation into checking.</p></details></article>
<article class="card full visual"><details id="bank-flow-details"><summary>The cash-account picture, month by month</summary><div class="legend"><span><i class="dot" style="background:var(--green)"></i>Bank inflows</span><span><i class="dot" style="background:var(--red)"></i>Bank outflows</span><span><i class="dot" style="background:var(--blue)"></i>Actual net change</span></div><svg id="overview-bank-chart" class="chart" viewBox="0 0 1000 290" role="img" aria-label="Closed-month bank cash movements"></svg><p class="note">Complete collected months only. Stock-sale funding is included in receipts; this is not a salary or net-worth-growth chart.</p></details></article>
<article class="card full m-skip"><details><summary>Decisions and unresolved records</summary>
<div class="decision"><strong>Define a cash floor <span class="tag">Undecided</span></strong><div class="note">Separate committed bill money from a three- or six-month essential-cost reserve.</div></div>
<div class="decision"><strong>Fund a seasonal travel allowance <span class="tag" id="travel-status"></span></strong><div class="note" id="travel-decision"></div></div>
<div class="decision"><strong>Calibrate the wealth path <span class="tag">Not forecast yet</span></strong><div class="note">Use actual compensation, forward vesting and location/tax assumptions instead of old market estimates.</div></div>
<div class="decision"><strong>Resolve the important review items</strong><div class="note" id="overview-review"></div></div>
</details></article>
<article class="card full m-skip"><details><summary>Source freshness and snapshot history</summary><div class="data-strip" id="data-freshness"></div><p class="note">Rebuilding renders saved data. Mapped Production balances replace corresponding manual rows in the current view, never in the historical snapshots. Plans, bill-payment status and stock-award schedules still need review.</p><h3>Snapshot history (preserved manual observations)</h3><div id="history"></div></details></article>
</div></section>
<section class="view active" role="tabpanel" aria-labelledby="tab-spending" id="spending" data-public><div class="grid">
<div class="planner" id="spend-planner">
  <div class="planner-controls card">
    <div class="filter-field"><label for="spend-account">Account</label><select id="spend-account" aria-label="Spending planner account filter"><option value="all">All accounts</option></select></div>
    <div class="filter-field"><label for="spend-month">Show</label><select id="spend-month" aria-label="Spending planner month"></select></div>
  </div>
  <div class="planner-summary">
    <article class="card visual" id="spend-summary"><div class="label" id="spend-summary-label"></div><div class="money-headline" id="spend-headline"></div><div class="label" id="spend-headline-caption"></div><div class="delta-line" id="spend-delta"></div><div class="foot" id="spend-pay-context"></div><svg id="spend-bars" class="chart" viewBox="0 0 760 300" role="img" aria-label="Posted spending by month with average and payroll comparison"></svg><div class="label" id="spend-posted-caption" hidden>Monthly chart · posted only</div><div class="spend-bars-legend" id="spend-bars-legend"></div><button type="button" class="action chart-table-toggle" id="spend-bars-table-toggle" aria-expanded="false">See chart as table</button><div class="table-wrap spend-table" id="spend-bars-table" hidden></div><div class="top-merchants"><h3>Top merchants</h3><div id="spend-merchants"></div></div><p class="note">Bars use posted, non-duplicate consumption kinds, net of classified refunds/credits. The dashed line is the closed-month average.</p></article>
  </div>
  <div class="planner-detail">
    <article class="card visual" id="spend-category-card"><div class="row"><h2>Category mix</h2><span class="pill" id="spend-donut-mode">Selected month</span></div><div class="segmented" role="group" aria-label="Planner mode"><button type="button" id="planner-mode-spending" aria-pressed="true">Spending</button><button type="button" id="planner-mode-average" aria-pressed="false">vs. average</button></div><div id="planner-donut-view"><div class="donut-layout"><svg id="spend-donut" class="donut" viewBox="0 0 260 260" role="img" aria-label="Selected month category donut"></svg><div><div class="drill" id="spend-drill" hidden><button type="button" class="action" id="spend-drill-back">‹ All categories</button><h3 id="spend-drill-title"></h3><div class="table-wrap tx-table" id="spend-drill-table"></div><div class="tx-card-list" id="spend-drill-cards"></div></div><div class="category-list" id="spend-category-list"></div><button type="button" class="action show-all-cats" id="spend-show-cats" hidden>Show all categories</button></div></div></div><div id="planner-average-view" hidden></div><p class="note">No category budgets are inferred. The comparison mode is labeled against the 6-month average.</p><p class="hosted-edit-row" id="spend-category-edit"></p></article>
  </div>
  <article class="card" id="upcoming" data-private><div class="row"><h2>Upcoming</h2><button type="button" class="action" data-jump="plan">Plan detail</button></div><div class="upcoming-list" id="upcoming-list"></div><p class="note">Bills and stock events are dated references, not proof of cash availability. Unknown values stay unknown.</p></article>
</div>
<details class="card full subpanel"><summary>Details</summary><div class="controls"><label for="period">View</label><select id="period"><option value="closed">Complete collected months</option><option value="all">All collected months, including partial</option></select><span class="note">Partial months never enter the full-month average.</span></div>
<div class="grid">
<article class="card metric"><div class="label">Selected identified spending</div><div class="value" id="period-spend"></div><div class="foot">Purchases / fees, less identified credits</div></article>
<article class="card metric"><div class="label">Closed-month spending average</div><div class="value" id="period-average"></div><div class="foot" id="period-closed"></div></article>
<article class="card metric"><div class="label">Unclassified outflows</div><div class="value warning" id="period-unknown"></div><div class="foot">Not quietly treated as zero spending</div></article>
<article class="card metric" data-private><div class="label">Stock / own-asset funding</div><div class="value" id="period-funding"></div><div class="foot">Cash funding, not another wage receipt</div></article>
<article class="card full"><h2>Every category, not just the largest slices</h2><div id="category-bars" class="bars"></div></article>
<article class="card full"><h2>Monthly detail</h2><div class="table-wrap" id="monthly-table"></div><p class="note">Card charges use their export dates, while bank payments may occur later. Loan interest is part of the loan payment, not another amount to add.</p></article>
<article class="card full"><h2>Recurring / frequent obligation candidates</h2><div class="table-wrap" id="recurring-table"></div><p class="note">Whole-collection totals and repeated patterns &mdash; not verified contracts or monthly subscription prices. Do not add them to spending again.</p></article>
</div></details><button type="button" class="m-flows-link" data-jump="history-flows"><span>Where the money goes</span><span aria-hidden="true">Flows ›</span></button></div></section>
<section class="view" role="tabpanel" aria-labelledby="tab-flows" id="history-flows"><div class="grid">
<p id="activity-history-scope" class="pill" hidden>Historical exports · before manual and reimbursement adjustments</p>
<article class="card full visual" id="budget-card"><div class="row"><h2 id="budget-title">Where the money goes</h2><div class="controls"><select id="budget-period" aria-label="Budget flow year"><option value="2026_matched">2026 Jan–Sep</option><option value="2025_matched">2025 Jan–Sep</option><option value="2025_full">2025 full year</option></select><div class="segmented" role="group" aria-label="Budget flow period"><button type="button" data-budget-mode="ytd" aria-pressed="true">Total</button><button type="button" data-budget-mode="month" aria-pressed="false">Average month</button></div><button type="button" class="toggle-btn" id="budget-cats" aria-pressed="false">Categories</button></div></div><div class="budget-mobile" id="budget-list"></div><div class="sankey-wrap"><svg id="budget-sankey" class="sankey budget-sankey" viewBox="0 0 1320 700" role="img" aria-label="Income to taxes, savings and spending flow"></svg></div><p class="note" id="budget-note"></p></article>
<article class="card full"><h2>Where spending went: 2025 vs 2026</h2>
<div class="controls"><label for="flow-period">Period</label><select id="flow-period"><option value="2026_matched">2026 Jan-Sep</option><option value="2025_matched">2025 Jan-Sep (matched)</option><option value="2025_full">2025 Jan-Dec (full year)</option></select></div>
<p class="note">Compare the same January-September months across years. The full-year 2025 option is for inspecting that year, not a like-for-like comparison with nine months of 2026. Spending is based on dated card, bank and Venmo purchases, net of classified refunds; loan principal, card bill payments, stock sales and transfers are not purchases.</p></article>
<article class="card full visual"><h2>What changed: 2025 vs 2026 (Jan–Sep)</h2><p class="delta-line" id="flow-category-summary"></p><div class="spend-bars-legend"><span><i class="dot" style="background:#58a6ff"></i>2025</span><span><i class="dot" style="background:#bc8cff"></i>2026</span></div><div class="yoy-list" id="flow-category-compare"></div><p class="note" id="flow-category-note"></p><section id="flow-category-detail" aria-live="polite" hidden><h3 id="flow-detail-title" tabindex="-1"></h3><p class="note" id="flow-detail-note"></p><button type="button" id="flow-full-year" class="category-pick">See all of 2025 for this category (including Oct-Dec)</button><div class="table-wrap" id="flow-detail-table"></div></section></article>
<details class="card full visual"><summary>Bank cash routing (separate cash-flow view)</summary><div class="row"><h2>Observed bank cash</h2><span class="pill" id="flow-range"></span></div><div class="sankey-wrap"><svg id="history-sankey" class="sankey budget-sankey" viewBox="0 0 1000 520" role="img" aria-label="Period bank cash sources and uses Sankey"></svg></div>
<div class="table-wrap" id="flow-bank-breakdown"></div>
<p class="note">This balances captured deposits against withdrawals and net cash change, not spending categories. Card bill settlement is not another purchase. Own-account transfers and stock-sale proceeds are not new earnings.</p></details>
<article class="card metric"><div class="label">Identified purchases / fees, net credits</div><div class="value small" id="flow-spending"></div><div class="foot">Cards, direct bank purchases, and Venmo</div></article>
<article class="card metric"><div class="label">Cash from paychecks</div><div class="value small" id="flow-payroll"></div><div class="foot">Excludes employer and payroll investment channels</div></article>
<article class="card metric"><div class="label">Own-asset receipts</div><div class="value small" id="flow-assets"></div><div class="foot">Funding, not new compensation</div></article>
<article class="card metric"><div class="label">Unresolved bank movements</div><div class="value small warning" id="flow-unknown"></div><div class="foot">Unknown receipts/outflows and cash withdrawals</div></article>
<article class="card half"><h2>Matched-period comparison</h2><div class="table-wrap" id="flow-compare"></div><p class="note">Full-year 2025 is available as its own view; never compare twelve months to nine as if periods match. Differences in cash movements are not retained wealth.</p></article>
<article class="card half"><h2>Identified spending channels</h2><div class="table-wrap" id="flow-purchases"></div><p class="note">Card charges and bank card settlements belong to different timelines. No card charge is counted a second time as a purchase when paid.</p></article>
<article class="card full visual"><h2>Spending seasonality: matched months</h2><div class="legend"><span><i class="dot" style="background:var(--blue)"></i>2025</span><span><i class="dot" style="background:var(--purple)"></i>2026</span></div><svg id="flow-monthly-chart" class="chart" viewBox="0 0 1000 280" role="img" aria-label="Identified spending by matched 2025 and 2026 months"></svg><div class="table-wrap" id="flow-monthly-table"></div><p class="note">Both series cover January-September. Differences may reflect travel timing and unknown spending; this is not a forecast.</p></article>
<article class="card full"><h2>Investment movements outside checking</h2><div class="table-wrap" id="flow-investment"></div><p class="note" id="flow-investment-note"></p></article>
<article class="card full"><h2>Payroll investments and stock delivered</h2><div class="table-wrap" id="flow-payroll-investments"></div><p class="note" id="flow-payroll-investments-note"></p></article>
<article class="card full"><h2>Loan payment evidence</h2><p class="note" id="flow-loan-evidence"></p></article>
<article class="card full"><h2>Coverage and unresolved reconciliation</h2><div class="context" id="flow-coverage"></div></article>
</div></section>
<section class="view" role="tabpanel" aria-labelledby="tab-plan" id="payroll"><div class="grid">
<article class="card metric"><div class="label">Current annualized base rate</div><div class="value" id="base"></div><div class="foot">Not total compensation</div></article>
<article class="card metric"><div class="label">Net per check</div><div class="value" id="check-net"></div><div class="foot" id="frequency"></div></article>
<article class="card metric"><div class="label">Employee allocations / check</div><div class="value" id="check-alloc"></div><div class="foot">ESPP sales may later fund spending</div></article>
<article class="card metric"><div class="label">Employer 401(k) match / check</div><div class="value" id="match"></div><div class="foot">Retirement wealth, not checking cash</div></article>
<article class="card full"><h2>One paycheck, reconciled</h2><p class="note" id="pay-period"></p><div class="stack" id="check-stack"></div><div class="table-wrap" id="check-table"></div></article>
<article class="card full visual"><h2>RSU vesting schedule &mdash; not just bank deposits</h2><p class="note" id="rsu-source-note"></p><div class="controls"><label for="rsu-price">Illustrative share price ($)</label><input id="rsu-price" type="number" min="0.01" step="0.01" placeholder="Not set" inputmode="decimal"><span class="note">Temporary assumption; not a live quote or saved policy</span></div><p class="note" id="rsu-price-note"></p><svg id="rsu-vesting-chart" class="chart" viewBox="0 0 1000 260" role="img" aria-label="Scheduled RSU shares by upcoming month"></svg><p class="note">Bars show scheduled gross shares in the next 12 complete calendar months. Illustrative dollars are before taxes, assume the same price at every vest, and depend on continued vesting eligibility. Future withholding and retained shares are unknown.</p><details><summary>All remaining scheduled vests</summary><div class="table-wrap" id="rsu-schedule-table"></div></details><details><summary>Actual vesting and withholding by collected month</summary><div class="table-wrap" id="rsu-history-table"></div><p class="note">Net delivery value is gross compensation minus recorded withholding at vest. It is not a verified sale receipt, final after-tax income, or current retained portfolio value. A later sale is not additional compensation.</p></details></article>
<article class="card half"><h2>Contribution caps change the cash picture</h2><div class="value small" id="pretax-ytd"></div><div class="note" id="cap-note"></div><div class="progress"><span id="cap-progress"></span></div><p class="context note" id="retirement-election-note"></p><p class="note">Payroll handling at the cap still needs confirmation. Do not assume a take-home increase or make a payroll change from this view.</p></article>
<article class="card half visual"><h2>What funded checking?</h2><div class="donut-layout"><svg id="funding-ring" class="donut" viewBox="0 0 240 240" role="img" aria-label="Closed-month bank receipt sources"></svg><div id="funding-key" class="chart-key"></div></div><p class="note">Complete collected months, captured bank accounts only. Asset-sale receipts are cash funding, not additional income after salary/vesting is counted.</p></article>
<article class="card m-skip full"><h2>Cash funding versus new earnings</h2><p class="note">The bank ledger records cash arrivals. A stock sale can move previously counted assets into checking; new vesting and the later sale must not be counted twice.</p><div class="table-wrap" id="funding-table"></div><p class="note">Unknown receipts, equity valuation and future vesting still require review. Historical receipts are not guaranteed future income.</p></article>
<article class="card m-skip full"><h2>Actual movements in captured bank accounts</h2><div class="table-wrap" id="bank-table"></div><p class="note">Includes card bills and funding movements even when another source mirrors them. Own-account legs may cancel in aggregate; timing can differ from spending recognition.</p></article>
</div></section>
<section class="view" role="tabpanel" aria-labelledby="tab-net-worth" id="portfolio"><div class="grid">
<article class="card m-skip metric"><div class="label">Gross tracked assets</div><div class="value" id="assets"></div></article>
<article class="card m-skip metric"><div class="label">Tracked liabilities</div><div class="value" id="debt"></div></article>
<article class="card m-skip metric"><div class="label">Card balances</div><div class="value" id="cards"></div><div class="foot">User reports paying full statements</div></article>
<article class="card m-skip metric"><div class="label">Student loans</div><div class="value" id="loans"></div><div class="foot">Not presumed high-interest debt</div></article>
<article class="card half visual"><h2>Taxable holdings at a glance</h2><div class="donut-layout"><svg id="holdings-ring" class="donut" viewBox="0 0 240 240" role="img" aria-label="Taxable holding weights"></svg><div id="holdings-key" class="chart-key"></div></div><div class="divider"></div><div class="label" id="concentration-label">Largest direct-stock concentration</div><div class="value small warning" id="concentration"></div><p class="note">Of taxable brokerage assets only. This is not a whole-portfolio or fund-look-through exposure calculation. A margin-enabled account is not proof of margin borrowing.</p></article>
<article class="card m-skip half"><h2>Liquidity is a different number</h2><div class="value" id="liquid-cash"></div><p class="note">Bank/payment-app cash and taxable brokerage cash, before upcoming bills. Retirement assets and the HSA are not an ordinary emergency fund; stocks are not reliable cash reserves.</p><p class="note">This snapshot excludes unreported property, unvested awards, potential taxes and other missing liabilities. Pending card activity is not fully captured.</p></article>
<article class="card full m-skip"><h2>Asset accounts</h2><div class="table-wrap" id="asset-table"></div></article>
<article class="card m-skip full"><h2>Taxable holding details</h2><div class="table-wrap" id="holdings-table"></div></article>
<article class="card full m-skip"><h2>Liability accounts</h2><div class="table-wrap" id="liability-table"></div></article>
</div></section>
<section class="view" role="tabpanel" aria-labelledby="tab-plan" id="planning"><div class="grid">
<article class="card half"><h2>Cash-buffer scratchpad</h2><p class="note">Neither target has been approved. Enter a draft monthly essential-cost estimate to compare both.</p><label for="essentials">Monthly essentials estimate ($)</label><div class="controls" style="margin-top:8px"><input id="essentials" type="number" min="0.01" step="0.01" placeholder="Not set" inputmode="decimal"><span class="note">Temporary; not saved</span></div><div class="mini">
<div class="box"><div class="label">Three-month scenario</div><div class="value small" id="buffer-three">Not modeled</div><div class="note" id="gap-three"></div></div>
<div class="box"><div class="label">Six-month scenario</div><div class="value small" id="buffer-six">Not modeled</div><div class="note" id="gap-six"></div></div></div><p class="note">Comparison uses gross observed cash before bills. Earmarked cash and a reviewed essential budget are unknown; this is not emergency-fund readiness.</p></article>
<article class="card half"><h2>Planning inputs</h2><div class="table-wrap" id="planning-table"></div></article>
<article class="card full"><h2>Seasonal travel fund</h2><p class="note" id="travel-period"></p><div class="mini">
<div class="box"><div class="label">Starting annual allowance</div><div class="value small" id="travel-annual"></div><div class="note" id="travel-average"></div></div>
<div class="box"><div class="label">Home / holiday allocation</div><div class="value small" id="travel-home"></div><div class="note">Protected part of the allowance, not proof cash has been set aside</div></div>
<div class="box"><div class="label">Other trips / retreats</div><div class="value small" id="travel-other"></div><div class="note">Separate from the home / holiday allocation</div></div>
<div class="box"><div class="label">Cash actually earmarked</div><div class="value small warning" id="travel-funded"></div><div class="note">Not inferred from account balances, gross vesting, or the allowance</div></div></div>
<p class="note" id="travel-funding"></p><p class="note">Fund in chunks from realized sale proceeds after withholding and any needed tax reserve, after bill commitments and emergency cash. RSU vests and ESPP purchases are not bank cash until sold. ESPP proceeds largely return salary already contributed; the later sale is not another wage receipt. Money used for travel is not retained investing.</p></article>
<article class="card full visual"><h2>Explore the scale of the goal</h2><p class="note">A hypothetical investment-growth sandbox, not a calibrated career or tax forecast. No contribution amount is assumed until you enter one.</p><div class="scenario-controls"><label for="scenario-monthly">Net NEW invested additions / month ($)<input id="scenario-monthly" type="number" min="0" step="0.01" placeholder="Enter a hypothetical amount" inputmode="decimal"></label><label for="scenario-years">Years<input id="scenario-years" type="number" min="1" max="20" step="1" placeholder="Choose a horizon"></label><button id="scenario-zero" type="button">Try no new additions</button></div><div id="scenario-status" class="chart-error"></div><svg id="scenario-chart" class="chart" viewBox="0 0 1000 310" role="img" aria-label="Hypothetical goal paths at 0, 4 and 7 percent returns"></svg><div class="legend"><span><i class="dot" style="background:var(--muted)"></i>0% assumed return</span><span><i class="dot" style="background:var(--blue)"></i>4% assumed return</span><span><i class="dot" style="background:var(--green)"></i>7% assumed return</span><span>Dashed line: recorded goal</span></div><div class="table-wrap" id="scenario-table"></div><details><summary>Read the model assumptions</summary><div class="context note" id="scenario-assumptions"></div></details></article>
<article class="card m-skip full"><h2>Projection status: not yet calibrated</h2><p class="note">The milestone is real; a precise future balance is not. This dashboard deliberately avoids importing the old dashboard's tax-retention, spending and job-timing assumptions as facts.</p><div class="context" id="projection-needs"></div></article>
<article class="card m-skip full"><h2>User-confirmed context</h2><div class="context" id="behavior"></div></article>
</div></section>
<section class="view" role="tabpanel" aria-labelledby="tab-review" id="review" data-public><div class="controls"><label for="review-filter">Filter</label><select id="review-filter"><option value="all">All review groups</option><option value="unknown">Unclassified cash movements</option><option value="expense">Purchase / spending labels</option><option value="funding">Asset funding and payment evidence</option></select></div><div class="grid">
<article class="card full"><div class="row"><h2>Uncertainty is part of the data</h2><span id="review-edit-link"></span></div><p class="note">Groups include tentative categories, possible reimbursements, unclassified outflows and the unmatched boundary card payment. Read the reason before deciding whether a cost or receipt belongs in the plan.</p><div class="table-wrap" id="review-table"></div></article>
<article class="card full"><details><summary>Coverage / calculation boundaries</summary><div class="context" id="limitations"></div><p class="note" id="record-counts"></p></details></article>
</div></section>
</main>
<footer><div><div class="source-list" id="sources"></div><p>Source of truth: dated records, Markdown profile, and reviewed classification inputs. No trades or account changes.</p></div><div>Rebuild locally: <code>python3 finance/dashboard.py</code><div id="generated"></div></div></footer>
</div>
<div id="chart-tooltip" data-public class="chart-tooltip" role="tooltip" hidden></div>
<script type="application/json" id="finance-data">__FINANCE_DATA__</script>
<script>
"use strict";
// Hide-values mode (set from the Atlas bar): balances, net worth, income and holdings are masked;
// spending stays visible. Everything outside [data-public] is private, as is pay-related text inside it.
let HIDE=/(?:^|;\s*)atlas_hide_values=1(?:;|$)/.test(document.cookie);const MASK="$•••";
// Masking rewrites text in place; originals are kept so values can be shown again without a reload.
const setMasking=(()=>{const ORIG=new Map(),ORIGA=new Map();let observer=null;
  const AMOUNT=/[−-]?\$\s?[\d,]+(?:\.\d+)?[KMB]?/g,SHARES=/\b[\d,]+(?:\.\d+)?(?=\s+(?:gross\s+)?(?:shares|units)\b)/gi;
  const PAY=/net pay|paycheck|payroll|\bpay\b|\bgap\b|income|salary|funding|receipt|deposit|transfer|dividend|interest|vest|rsu|espp|contribution|inflow/i;
  const QTY=/quantity|shares|units/i;
  const open=el=>!!el&&!!el.closest("[data-public]")&&!el.closest("[data-private]");
  const header=cell=>{const t=cell.closest("table"),th=t&&t.querySelectorAll("thead th, tr:first-child th")[cell.cellIndex];return th?th.textContent:"";};
  const hidden=(el,text)=>{if(!open(el))return true;if(PAY.test(text))return true;const cell=el.closest("td,th");if(cell&&PAY.test(header(cell)))return true;const row=el.closest("tr,.tx-card");return !!row&&PAY.test(row.textContent);};
  const text=n=>{const el=n.parentElement;if(!el||el.closest("script,style"))return;let v=n.data.replace(SHARES,"•••");
    if(v.includes("$")&&hidden(el,v))v=v.replace(AMOUNT,MASK);const cell=el.closest("td");if(cell&&!open(el)&&QTY.test(header(cell)))v=v.replace(/\d[\d,.]*/g,"•••");if(v!==n.data){ORIG.set(n,n.data);n.data=v;}};
  const attr=el=>{for(const name of ["title","aria-label","data-tip"]){const v=el.getAttribute&&el.getAttribute(name);if(v&&/\$|shares/i.test(v)&&hidden(el,name==="data-tip"?"":v)){const m=v.replace(SHARES,"•••").replace(AMOUNT,MASK);if(m!==v){if(!ORIGA.has(el))ORIGA.set(el,{});ORIGA.get(el)[name]=v;el.setAttribute(name,m);}}}};
  const scan=root=>{if(root.nodeType===3)return text(root);if(root.nodeType!==1)return;attr(root);const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);for(let n=w.nextNode();n;n=w.nextNode())n.nodeType===3?text(n):attr(n);};
  return on=>{document.documentElement.classList.toggle("hide-values",on);
    if(on){if(observer)return;observer=new MutationObserver(list=>{for(const m of list){if(m.type==="characterData")text(m.target);else if(m.type==="attributes")attr(m.target);else m.addedNodes.forEach(scan);}});
      observer.observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:["title","aria-label","data-tip"]});scan(document.body);return;}
    observer?.disconnect();observer=null;ORIG.forEach((v,n)=>{n.data=v;});ORIGA.forEach((attrs,el)=>Object.entries(attrs).forEach(([k,v])=>el.setAttribute(k,v)));ORIG.clear();ORIGA.clear();};})();
if(HIDE)setMasking(true);
const D=JSON.parse(document.getElementById("finance-data").textContent), S=D.snapshot, P=D.profile, R=D.spending;
const $=id=>document.getElementById(id);
const money=v=>v===null||v===undefined?"Not recorded":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2}).format(v/100);
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const set=(id,value)=>$(id).textContent=value;
const colors=["#c2477a","#ef6461","#7b8aa3","#5ab4c5","#3f8f7f","#3f7fd8","#c9902f","#8fc1f0","#e07a2e","#9b59b6","#6fcab4","#c191d6","#f2b84b","#6aa5ff"];
const money0=v=>v===null||v===undefined?"Unknown":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(v/100);
const monthName=m=>new Date(m+"-02T00:00:00").toLocaleDateString("en-US",{month:"long",year:"numeric"});
const shortMonth=m=>new Date(m+"-02T00:00:00").toLocaleDateString("en-US",{month:"short"});
function stableHash(text){let h=2166136261;for(const ch of String(text)){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}return h>>>0;}
let categoryColorMap=null;
function categoryColor(name){if(!categoryColorMap){const totals=new Map();(D.transactions||[]).filter(t=>t.status==="posted"&&!t.duplicate_of&&(D.consumption_kinds||[]).includes(t.kind)).forEach(t=>totals.set(t.category,(totals.get(t.category)||0)-t.amount_cents));const ranked=[...totals].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));categoryColorMap=new Map(ranked.map(([n],i)=>[n,colors[i%colors.length]]));}return categoryColorMap.get(name)||colors[stableHash(name)%colors.length];}
const sum=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
const tipPayload=(title,rows)=>({title,rows});
function tipAttrs(title,rows){const data=tipPayload(title,rows);return `data-tip="${esc(JSON.stringify(data))}" tabindex="0" aria-label="${esc(title+": "+rows.map(r=>r.join(" ")).join("; "))}"`;}
function hideTooltip(){$("chart-tooltip").hidden=true;}
function showTooltip(data,x,y){
  const box=$("chart-tooltip");box.replaceChildren();const title=document.createElement("div");title.className="tooltip-title";title.textContent=data.title;box.append(title);
  data.rows.forEach(([label,value])=>{const row=document.createElement("div");row.className="tooltip-row";const name=document.createElement("span"),amount=document.createElement("span");name.textContent=label;amount.textContent=HIDE&&/net pay|\bgap\b|income|funding/i.test(label)?MASK:value;row.append(name,amount);box.append(row);});
  box.hidden=false;const rect=box.getBoundingClientRect();box.style.left=Math.max(8,Math.min(innerWidth-rect.width-8,x+14))+"px";box.style.top=Math.max(8,Math.min(innerHeight-rect.height-8,y+14))+"px";
}
function scenarioHover(event,svg){
  const state=svg._hoverSeries;if(!state)return false;const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;const local=point.matrixTransform(svg.getScreenCTM().inverse());
  if(local.x<state.left||local.x>state.width-state.right||local.y<state.top||local.y>state.height-state.bottom)return false;
  const year=Math.max(0,Math.min(state.years,Math.round((local.x-state.left)/(state.width-state.left-state.right)*state.years)));
  const rows=state.series.map(s=>[s.rate+"% assumed return",money(s.values[year])]);if(P.goal_cents!==null)rows.push(["Recorded goal",money(P.goal_cents)]);
  showTooltip(tipPayload("Hypothetical year "+year,rows),event.clientX,event.clientY);return true;
}
document.addEventListener("pointermove",event=>{if(!(event.target instanceof Element))return;const svg=event.target.closest("#scenario-chart");if(svg&&scenarioHover(event,svg))return;const owner=event.target.closest("[data-tip]");if(owner)showTooltip(JSON.parse(owner.dataset.tip),event.clientX,event.clientY);else hideTooltip();});
document.addEventListener("focusin",event=>{if(!(event.target instanceof Element))return;const owner=event.target.closest("[data-tip]");if(owner){applyChartHover(owner);const rect=owner.getBoundingClientRect();showTooltip(JSON.parse(owner.dataset.tip),rect.left+rect.width/2,rect.top+rect.height/2);}});
document.addEventListener("focusout",()=>{hideTooltip();clearChartHover();});document.addEventListener("scroll",()=>{hideTooltip();clearChartHover();},true);
window.addEventListener("blur",()=>{hideTooltip();clearChartHover();});
document.addEventListener("pointerdown",event=>{if(!(event.target instanceof Element))return;const owner=event.target.closest("[data-tip]");if(owner)showTooltip(JSON.parse(owner.dataset.tip),event.clientX,event.clientY);else hideTooltip();});
document.addEventListener("keydown",event=>{if(event.key==="Escape"){hideTooltip();clearChartHover();}});

let activeChartOwner=null;
function chartHoverScope(owner){return owner.closest("svg")||owner.closest(".bars")||owner.closest(".fund-visual")||owner.parentElement;}
function resetDonutCenter(svg){
  if(!svg)return;
  if(svg.id==="spend-donut"&&plannerState?.category){setSpendDonutCenter(plannerState.category);return;}
  if(svg._centerText){svg.querySelectorAll("text").forEach((t,i)=>{if(svg._centerText[i]!==undefined)t.textContent=svg._centerText[i];});}
}
function setSpendDonutCenter(name){
  const rows=plannerCategories(),positive=rows.filter(r=>r.value_cents>0),total=sum(positive,"value_cents"),row=positive.find(r=>r.name===name);if(!row||!total)return;
  const short=row.name.length>20?row.name.slice(0,18)+"…":row.name;
  if($("spend-donut-name"))set("spend-donut-name",short+" ›");
  if($("spend-donut-amount"))set("spend-donut-amount",money0(row.value_cents));
  if($("spend-donut-share"))set("spend-donut-share",(row.value_cents/total*100).toFixed(1)+"% of spending");
}
function clearChartHover(){
  if(!activeChartOwner)return;
  const scope=chartHoverScope(activeChartOwner);scope?.querySelectorAll?.(".is-hover,.is-dim").forEach(el=>{el.classList.remove("is-hover","is-dim");el.style.filter="";el.style.transform="";if(el.dataset.prevOpacity!==undefined){el.style.opacity=el.dataset.prevOpacity;delete el.dataset.prevOpacity;}});
  resetDonutCenter(activeChartOwner.closest?.(".donut"));activeChartOwner=null;
}
function applyChartHover(owner){
  if(!owner||owner===activeChartOwner)return;clearChartHover();activeChartOwner=owner;
  const scope=chartHoverScope(owner);const marks=[...scope.querySelectorAll("[data-tip]")].filter(el=>el!==owner);
  marks.forEach(el=>{el.classList.add("is-dim");if(el.dataset.prevOpacity===undefined)el.dataset.prevOpacity=el.style.opacity||"";el.style.opacity=owner.closest(".sankey")?"0.16":"0.52";});owner.classList.add("is-hover");owner.style.filter="brightness(1.18)";if(owner.closest(".chart")||owner.closest(".flow-chart"))owner.style.transform="scale(1.05)";if(owner.classList.contains("fill")||owner.closest(".fund-visual"))owner.style.transform="scaleX(1.045)";
  if(owner.closest(".sankey")){owner.style.filter="brightness(1.25)";owner.style.transform="";}
  const donut=owner.closest(".donut");
  if(donut){
    owner.style.filter="brightness(1.2)";
    if(!donut._centerText)donut._centerText=[...donut.querySelectorAll("text")].map(t=>t.textContent);
    const box=owner.getBBox?.();if(box){const cx=box.x+box.width/2,cy=box.y+box.height/2,center=donut.id==="spend-donut"?130:120,dx=cx-center,dy=cy-center,len=Math.max(1,Math.hypot(dx,dy));owner.style.setProperty("--hover-x",(dx/len*5).toFixed(2)+"px");owner.style.setProperty("--hover-y",(dy/len*5).toFixed(2)+"px");owner.style.transform=`translate(${(dx/len*5).toFixed(2)}px,${(dy/len*5).toFixed(2)}px)`;}
    if(donut.id==="spend-donut"&&owner.dataset.cat)setSpendDonutCenter(owner.dataset.cat);
    else{try{const data=JSON.parse(owner.dataset.tip),texts=donut.querySelectorAll("text");if(texts[0]&&data.rows?.[0])texts[0].textContent=data.rows[0][1];if(texts[1])texts[1].textContent=data.title.length>24?data.title.slice(0,22)+"…":data.title;}catch(_){}}
  }
}
document.addEventListener("pointerover",event=>{if(!(event.target instanceof Element))return;const owner=event.target.closest("[data-tip]");if(owner)applyChartHover(owner);});
document.addEventListener("pointerout",event=>{if(!(event.target instanceof Element))return;const owner=event.target.closest("[data-tip]");if(owner&&(!event.relatedTarget||!owner.contains(event.relatedTarget)))clearChartHover();});
function editLink(t){return D.hosted&&t&&t.id?`<a class="edit-link" href="/finance/transactions?id=${encodeURIComponent(t.id)}" target="_top" rel="noopener">✎ Edit</a>`:"";}
function reviewEditLink(){return D.hosted?'<a class="edit-link" href="/finance/transactions?filter=review" target="_top" rel="noopener">Categorize transactions →</a>':"";}
function tableHTMLRaw(headers,rows){return `<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map((c,i)=>`<td data-label="${esc(headers[i]??"")}"${i>0&&/^-?[$\d]/.test(String(c))?' class="num"':""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;}
function tableHTML(headers,rows){return `<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map((c,i)=>`<td data-label="${esc(headers[i]??"")}"${i>0&&/^-?[$\d]/.test(String(c))?' class="num"':""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;}
function barHTML(rows,total){return rows.map((r,i)=>`<div><div class="bar-label"><span>${esc(r.name)}</span><span>${money(r.value_cents)}</span></div><div class="track"><div class="fill" ${tipAttrs(r.name,[["Value",money(r.value_cents)]])} style="width:${total>0?Math.max(0,Math.min(100,r.value_cents/total*100)):0}%;background:${colors[i%colors.length]}"></div></div></div>`).join("");}
const compact=v=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",notation:"compact",maximumFractionDigits:1}).format(v/100);
function ring(svgId,keyId,rows,label){
  const positive=rows.filter(r=>r.value_cents!==null&&r.value_cents>0),total=sum(positive,"value_cents");
  const point=(radius,angle)=>[120+radius*Math.cos(angle),120+radius*Math.sin(angle)].join(" ");
  let angle=-Math.PI/2,svg='<circle cx="120" cy="120" r="84" fill="none" stroke="#30363d" stroke-width="22"/>';
  positive.forEach((r,i)=>{const span=r.value_cents/total*Math.PI*2,end=angle+span,large=span>Math.PI?1:0;let path;if(span>=Math.PI*2-1e-10){const middle=angle+Math.PI;path=`M ${point(95,angle)} A 95 95 0 1 1 ${point(95,middle)} A 95 95 0 1 1 ${point(95,end)} L ${point(73,end)} A 73 73 0 1 0 ${point(73,middle)} A 73 73 0 1 0 ${point(73,angle)} Z`;}else{path=`M ${point(95,angle)} A 95 95 0 ${large} 1 ${point(95,end)} L ${point(73,end)} A 73 73 0 ${large} 0 ${point(73,angle)} Z`;}svg+=`<path ${tipAttrs(r.name,[["Value",money(r.value_cents)],["Share of chart total",(r.value_cents/total*100).toFixed(2)+"%"]])} d="${path}" fill="${r.color||colors[i%colors.length]}"/>`;angle=end;});
  svg+=`<text x="120" y="115" text-anchor="middle" font-size="21" font-weight="650">${esc(money(total))}</text><text x="120" y="137" text-anchor="middle" font-size="10" style="fill:var(--muted)">${esc(label)}</text>`;
  $(svgId).innerHTML=svg;$(svgId).dataset.totalCents=String(total);
  $(keyId).innerHTML=rows.map((r,i)=>{const pct=total>0&&r.value_cents>0?r.value_cents/total*100:0;return `<div class="key-row"><i class="dot" style="background:${r.color||colors[i%colors.length]}"></i><span>${esc(r.name)}<small>${r.value_cents===null?"Unvalued":pct>0&&pct<.1?"Less than 0.1%":pct.toFixed(1)+"%"}</small></span><span class="num">${money(r.value_cents)}</span></div>`;}).join("");
}
function liquidity(){
  const maximum=Math.max(1,...D.liquidity_groups.filter(r=>r.value_cents!==null).map(r=>r.value_cents));
  const palette={cash:"#3fb950",market:"#58a6ff",restricted:"#bc8cff",plan:"#d29922",other:"#8b949e"};
  $("liquidity-chart").innerHTML=D.liquidity_groups.map(r=>`<div class="liquidity-row"><div class="bar-label"><span>${esc(r.name)}</span><strong>${money(r.value_cents)}</strong></div><div class="track"><div class="fill" style="width:${r.value_cents===null?0:r.value_cents/maximum*100}%;background:${palette[r.level]}"></div></div><div class="note">${esc(r.note)}</div></div>`).join("");
}
function payFlow(){
  if(!D.payroll){$("overview-pay-flow").innerHTML='<text x="30" y="50">Verified payroll unavailable.</text>';return;}
  const q=D.payroll,gross=q.gross_earnings.current_cents;
  const rows=[
    {name:"Checking cash",value:q.net_pay.current_cents,color:"#3fb950"},
    {name:"401(k), ESPP and HSA",value:q.employee_payroll_allocations_current_cents,color:"#bc8cff"},
    {name:"Taxes",value:q.taxes.current_cents,color:"#f85149"},
    {name:"Other cash benefits",value:q.check_segments.find(r=>r.name==="Other cash benefits").value_cents,color:"#8b949e"}
  ];
  if(rows.reduce((n,r)=>n+r.value,0)!==gross)throw new Error("Paycheck flow does not balance");
  let sy=55,dy=20,svg='';
  rows.forEach(r=>{const width=r.value/gross*250,height=Math.max(40,width),sourceY=sy+width/2,targetY=dy+height/2,tip=tipAttrs(r.name,[["This paycheck",money(r.value)],["Share of gross",(r.value/gross*100).toFixed(2)+"%"]]);svg+=`<path ${tip} d="M 235 ${sourceY} C 420 ${sourceY}, 480 ${targetY}, 700 ${targetY}" fill="none" stroke="${r.color}" stroke-opacity=".3" stroke-width="${width}"/><g ${tip}><rect x="700" y="${dy}" width="235" height="${height}" rx="7" fill="${r.color}" fill-opacity=".14" stroke="${r.color}" stroke-opacity=".45"/><text x="713" y="${targetY-4}">${esc(r.name)}</text><text x="713" y="${targetY+15}" font-weight="650">${esc(money(r.value))}</text></g>`;sy+=width;dy+=height+17;});
  svg+=`<g ${tipAttrs("Gross base paycheck",[["Gross",money(gross)],...rows.map(r=>[r.name,money(r.value)])])}><rect x="40" y="55" width="195" height="250" rx="9" fill="#1a2a3e" stroke="#58a6ff"/><text x="137" y="165" text-anchor="middle">Gross base paycheck</text><text x="137" y="192" text-anchor="middle" font-size="23" font-weight="650">${esc(money(gross))}</text></g><text x="40" y="345" style="fill:var(--muted)">Line widths show actual dollars; no employer match is added to gross salary.</text>`;
  $("overview-pay-flow").innerHTML=svg;$("overview-pay-flow").dataset.totalCents=String(gross);
}
function bankChart(svgId,rows){
  const w=Math.max(420,$(svgId).clientWidth||1000),h=290,l=64,r=20,t=22,b=42;
  $(svgId).setAttribute("viewBox",`0 0 ${w} ${h}`);
  const high=Math.max(1,...rows.flatMap(row=>[row.bank_inflows_cents,row.bank_outflows_cents,row.bank_net_change_cents])),low=Math.min(0,...rows.map(row=>row.bank_net_change_cents));
  const y=value=>t+(high-value)/(high-low)*(h-t-b),zero=y(0);let svg='';
  for(let i=0;i<=4;i++){const value=low+(high-low)*i/4,py=y(value);svg+=`<line x1="${l}" y1="${py}" x2="${w-r}" y2="${py}" stroke="#30363d"/><text x="${l-7}" y="${py+4}" text-anchor="end">${esc(compact(value))}</text>`;}
  svg+=`<line x1="${l}" y1="${zero}" x2="${w-r}" y2="${zero}" stroke="#8b949e" stroke-width="1.2"/>`;
  const step=(w-l-r)/Math.max(1,rows.length),bw=Math.min(27,step*.21);
  rows.forEach((row,i)=>{const center=l+step*(i+.5),tip=tipAttrs(row.month+(row.partial?" (partial)":""),[["Bank inflows",money(row.bank_inflows_cents)],["Bank outflows",money(row.bank_outflows_cents)],["Actual net change",money(row.bank_net_change_cents)]]);[[row.bank_inflows_cents,"#3fb950",-bw-2],[row.bank_outflows_cents,"#f85149",0],[row.bank_net_change_cents,"#58a6ff",bw+2]].forEach(([v,color,offset])=>{const py=y(v);svg+=`<rect ${tip} x="${center+offset}" y="${Math.min(zero,py)}" width="${bw-2}" height="${Math.abs(py-zero)}" fill="${color}" rx="2"/>`;});svg+=`<text x="${center}" y="${h-14}" text-anchor="middle">${esc(row.month.slice(5))}${row.partial?"*":""}</text>`;});
  $(svgId).innerHTML=svg;
}
const CATEGORY_GROUPS=__CATEGORY_GROUPS__;
const OTHER_GROUP="Other";
function categoryGroup(name){return name.startsWith("Shared & other / ")?OTHER_GROUP:(CATEGORY_GROUPS.find(g=>g[2].includes(name)||name.startsWith(g[0]+" / "))||[OTHER_GROUP])[0];}
function groupColor(group){return (CATEGORY_GROUPS.find(g=>g[0]===group)||[0,"#8b949e"])[1];}
function budgetFlows(key){
  const period=D.history_flows?.periods?.[key],pay=period?.payroll_investments?.budget;
  if(!pay)return null;
  const t=period.totals_cents,ch=Object.fromEntries(period.payroll_investments.rows.map(r=>[r.name,r.value_cents]));
  const gross=pay.gross,net=pay.net,taxes=pay.taxes,k401=ch["Employee 401(k)"],hsa=ch["Employee HSA"],espp=ch["ESPP contributions before share purchase/sales"];
  const bonus=pay.bonus,rsu=pay.rsu_gross,rsuKept=rsu-pay.rsu_withholding;
  const salary=pay.salary,otherPay=gross-salary-bonus-rsu;
  // Whatever the paystub deducts beyond the named lines (insurance, benefit credits) stays explicit.
  const otherDeductions=gross-taxes-k401-hsa-espp-rsuKept-net;
  if(otherPay<0)throw new Error("Payroll earnings do not reconcile to gross pay");
  const nodes=[],links=[],node=(id,label,col,color,left=false)=>nodes.push({id,label,col,color,left}),link=(s,t,v)=>{if(v>0)links.push({s,t,v});};
  if(period.categories.reduce((n,r)=>n+r.value_cents,0)!==t.spending)throw new Error("Budget categories do not reconcile to spending");
  const match=ch["Employer 401(k) match"]||0,erhsa=ch["Employer HSA"]||0,shares=espp+rsuKept;
  // Card reward credits fund spending, so they enter as a source instead of shrinking a category.
  const credits=-period.categories.filter(r=>r.value_cents<0).reduce((n,r)=>n+r.value_cents,0);
  const groups=CATEGORY_GROUPS.map(([name,color])=>({name,color,cats:period.categories.filter(r=>r.value_cents>0&&categoryGroup(r.name)===name).sort((a,b)=>b.value_cents-a.value_cents)}))
    .map(g=>Object.assign(g,{total:g.cats.reduce((n,r)=>n+r.value_cents,0)})).filter(g=>g.total>0).sort((a,b)=>b.total-a.total);
  const living=groups.reduce((n,g)=>n+g.total,0);
  const payCredits=Math.max(0,-otherDeductions),benefits=Math.max(0,otherDeductions);
  const netIncome=net+shares+payCredits;
  // Net income pays the loan and any tax bill, then living expenses; card credits cover part of living.
  const needs=living-credits+t.debt_service+t.extra_taxes,gap=needs-netIncome;
  const fromSavings=Math.max(0,gap),saved=Math.max(0,-gap);
  // Spending beyond take-home pay is funded by selling the ESPP/RSU shares counted in net income.
  const takeHome=net+payCredits,sold=Math.min(Math.max(0,needs-takeHome),shares),held=Math.min(saved,shares-sold),cash=saved-held;

  node("salary","Salary",0,"#3fb950");node("bonus","Bonus",0,"#56d364");node("rsu","RSU vests",0,"#2ea043");node("otherpay","Other pay",0,"#7ee787");node("credits","Pay credits",0,"#7ee787");
  node("gross","Gross pay",1,"#58a6ff");
  node("match","Employer 401(k) match",2,"#7ee787",true);node("erhsa","Employer HSA",2,"#7ee787",true);
  node("pretax","Pre-tax benefits",2,"#d29922");node("netinc","Net income",2,"#39c5cf");node("taxes","Taxes",2,"#f85149");
  node("rewards","Card rewards & credits",2,"#7ee787",true);node("fromsav","From savings",2,"#e3b341",true);
  node("k401","401(k)",3,"#3fb950");node("hsa","HSA",3,"#56d364");node("otherded","Benefits & insurance",3,"#8b949e");
  node("savings","Savings",3,"#a371f7");node("pool","Living expenses",3,"#db61a2");node("loan","Student loan",3,"#db6d28");node("taxbill","Extra tax payments",3,"#ff7b72");
  const TAX_NAMES={"Federal Income Tax":"Federal income tax","Social Security Tax":"Social Security","Medicare Tax":"Medicare","WA Cares Fund LTC":"WA Cares (long-term care)"},TAX_COLORS=["#f85149","#ff7b72","#ffa198","#ffc1ba","#da3633"];
  const taxRows=(pay.tax_lines||[]).filter(r=>r.value_cents>0).sort((a,b)=>b.value_cents-a.value_cents);
  taxRows.forEach((r,i)=>node("tax"+i,TAX_NAMES[r.name]||r.name,3,TAX_COLORS[i%TAX_COLORS.length]));
  node("retire","Retirement",4,"#3fb950");node("held","ESPP + RSU shares kept",4,"#bc8cff");node("cash","Left in cash",4,"#a5d6ff");

  link("salary","gross",salary);link("bonus","gross",bonus);link("rsu","gross",rsu);link("otherpay","gross",otherPay);
  link("gross","pretax",k401+hsa+benefits);link("gross","netinc",net+shares);link("gross","taxes",taxes);link("credits","netinc",payCredits);
  link("pretax","k401",k401);link("pretax","hsa",hsa);link("pretax","otherded",benefits);
  link("match","k401",match);link("erhsa","hsa",erhsa);link("k401","retire",k401+match);link("hsa","retire",hsa+erhsa);
  taxRows.forEach((r,i)=>link("taxes","tax"+i,r.value_cents));
  link("netinc","savings",saved);link("netinc","pool",living-credits-fromSavings);link("netinc","loan",t.debt_service);link("netinc","taxbill",t.extra_taxes);
  link("rewards","pool",credits);link("fromsav","pool",fromSavings);
  link("savings","held",held);link("savings","cash",cash);
  groups.forEach((g,gi)=>{node("g"+gi,g.name,4,g.color);link("pool","g"+gi,g.total);
    // A lone category named like its group would just repeat the label.
    if(g.cats.length===1&&g.cats[0].name===g.name)return;
    g.cats.forEach((r,ci)=>{node(`g${gi}c${ci}`,r.name,5,g.color);link("g"+gi,`g${gi}c${ci}`,r.value_cents);});});
  return {nodes,links,gross,gap,sold,fromSavings,months:period.months.length,end:period.end,payEnd:period.payroll_investments.date};
}
// Phones get the same flows as a tap-to-expand list; a 5-column Sankey can't fit 360px.
function budgetListHTML(flows,div){
  const byId=Object.fromEntries(flows.nodes.map(n=>[n.id,n])),gross=flows.gross/div,amt=v=>esc(money0(Math.round(v)));
  const pct=v=>(v/gross*100).toFixed(v/gross<.1?1:0)+"%";
  const outs=id=>flows.links.filter(l=>l.s===id&&l.t!=="retire"),adds=id=>flows.links.filter(l=>l.t===id&&l.s!=="gross"&&(byId[l.s].left||byId[l.s].col===0)&&id!=="gross");
  const row=(n,v,cls="")=>`<span class="bl-row ${cls}"><span class="bl-name"><i style="background:${n.color}"></i>${esc(n.label)}</span><span class="bl-amt">${amt(v)}<small>${pct(v)}</small></span><span class="bl-bar"><b style="width:${Math.min(100,v/gross*100).toFixed(1)}%;background:${n.color}"></b></span></span>`;
  const item=l=>{const n=byId[l.t],kids=outs(n.id).map(item).join(""),extra=adds(n.id).map(e=>`<li class="bl-add">+ ${esc(byId[e.s].label)} ${amt(e.v/div)}</li>`).join("");
    return kids||extra?`<li><details${["netinc","pool"].includes(n.id)?" open":""}><summary>${row(n,l.v/div)}</summary><ul>${extra}${kids}</ul></details></li>`:`<li>${row(n,l.v/div)}</li>`;};
  const sources=flows.links.filter(l=>l.t==="gross").map(l=>`${esc(byId[l.s].label)} ${amt(l.v/div)}`).join(" · ");
  return `<div class="bl-head">${row(byId.gross,gross,"bl-total")}<p class="note">${sources}</p></div><ul class="budget-list">${outs("gross").map(item).join("")}</ul>`;
}
let budgetMode="ytd",budgetPeriod="2026_matched",budgetCats=false;
function renderBudgetSankey(){
  const svg=$("budget-sankey"),flows=budgetFlows(budgetPeriod);
  if(!flows){$("budget-list").innerHTML="";svg.innerHTML='<text x="660" y="60" text-anchor="middle">Verified paystub totals are not available for this period.</text>';set("budget-note","");return;}
  const div=budgetMode==="month"?flows.months:1,nodes=flows.nodes.filter(n=>budgetCats||n.col<5),keep=new Set(nodes.map(n=>n.id)),links=flows.links.filter(l=>keep.has(l.t));
  $("budget-list").innerHTML=budgetListHTML(flows,div);
  links.forEach(l=>l.w=l.v/div);
  const byId=Object.fromEntries(nodes.map(n=>[n.id,Object.assign(n,{inV:0,outV:0})]));
  links.forEach(l=>{byId[l.s].outV+=l.w;byId[l.t].inV+=l.w;});
  const used=nodes.filter(n=>n.inV||n.outV);used.forEach(n=>n.v=Math.max(n.inV,n.outV));
  const W=1320,X=budgetCats?[170,360,550,740,930,1110]:[180,410,640,870,1100],NW=14,top=24,usable=620;
  const cols=X.map((_,c)=>used.filter(n=>n.col===c)),gapOf=c=>c.length>10?6:16;
  const scale=Math.min(...cols.filter(c=>c.length).map(c=>(usable-gapOf(c)*(c.length-1))/c.reduce((n,x)=>n+x.v,0)));
  let H=0;
  // Small nodes still get room for their two-line label.
  cols.forEach(c=>{let yy=top;c.forEach(n=>{n.h=Math.max(2,n.v*scale);n.y=yy+Math.max(0,(30-n.h)/2);n.x=X[n.col];n.so=0;n.to=0;yy+=Math.max(n.h,30)+gapOf(c);});H=Math.max(H,yy);});
  svg.setAttribute("viewBox",`0 0 ${W} ${H+20}`);
  const pct=v=>(v/(flows.gross/div)*100).toFixed(v/(flows.gross/div)<.1?1:0)+"%",fmt=v=>money0(Math.round(v));
  let out="";
  // Stack ribbons at each end in the order of the node at the other end, so they don't cross.
  links.slice().sort((a,b)=>byId[a.t].y-byId[b.t].y).forEach(l=>{const a=byId[l.s];l.h=l.w*scale;l.y0=a.y+a.so;a.so+=l.h;});
  links.slice().sort((a,b)=>byId[a.s].y-byId[b.s].y).forEach(l=>{const b=byId[l.t];l.y1=b.y+b.to;b.to+=l.h;});
  links.forEach(l=>{
    const a=byId[l.s],b=byId[l.t],h=l.h,y0=l.y0,y1=l.y1;
    const x0=a.x+NW,x1=b.x,m=(x0+x1)/2;
    const tip=tipAttrs(a.label+" → "+b.label,[["Amount",fmt(l.w)],["Share of gross pay",pct(l.w)]]);
    out+=`<path ${tip} d="M${x0} ${y0}C${m} ${y0},${m} ${y1},${x1} ${y1}L${x1} ${y1+h}C${m} ${y1+h},${m} ${y0+h},${x0} ${y0+h}Z" fill="${a.col===0||a.left?a.color:b.color}" fill-opacity=".38"/>`;
  });
  used.forEach(n=>{
    const left=n.col===0||n.left,tx=left?n.x-8:n.x+NW+8,anchor=left?"end":"start",mid=n.y+n.h/2;
    const shown=n.v;
    out+=`<rect ${tipAttrs(n.label,[["Amount",fmt(shown)],["Share of gross pay",pct(shown)]])} x="${n.x}" y="${n.y}" width="${NW}" height="${n.h}" rx="2" fill="${n.color}"/>`;
    out+=`<text x="${tx}" y="${mid-1}" text-anchor="${anchor}" font-weight="650">${esc(n.label)}</text><text class="amt" x="${tx}" y="${mid+13}" text-anchor="${anchor}">${esc(fmt(shown))} · ${esc(pct(shown))}</text>`;
  });
  svg.innerHTML=out;
  document.querySelectorAll("[data-budget-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.budgetMode===budgetMode)));
  const year=flows.end.slice(0,4),span=flows.months===12?"full year":"Jan–Sep";
  set("budget-title",`Where the money goes: ${year} ${span}${budgetMode==="month"?" · average month":""}`);
  set("budget-note",`Paystub year-to-date through ${flows.payEnd}; spending, loan and tax payments are matched ${flows.months} months through ${flows.end}${budgetMode==="month"?", divided by "+flows.months:""}. Percentages are of gross pay. Spending is grouped (Housing, Food, …) and then split into categories; card reward credits are shown as a source. RSU vests count at their vest value; RSU and ESPP shares stay invested until sold. `+
    `Net income is take-home pay plus ESPP and RSU shares kept after withholding; spending beyond take-home pay is treated as funded by selling those shares, so it is not extra income. `+
    `401(k) includes any Roth or after-tax contributions. "Left in cash" is net income not spent, before transfers to investments.`+(flows.fromSavings>0?` "From savings" covers spending beyond all net income.`:""));
}
document.querySelectorAll("[data-budget-mode]").forEach(b=>b.addEventListener("click",()=>{budgetMode=b.dataset.budgetMode;renderBudgetSankey();}));
$("budget-cats").addEventListener("click",()=>{budgetCats=!budgetCats;$("budget-cats").setAttribute("aria-pressed",String(budgetCats));renderBudgetSankey();});
$("budget-period").addEventListener("change",event=>{budgetPeriod=event.target.value;renderBudgetSankey();});
function renderCategoryComparison(before,after){
  const prior=new Map(before.categories.map(row=>[row.name,row.value_cents]));
  const current=new Map(after.categories.map(row=>[row.name,row.value_cents]));
  for(const p of [before,after]){
    if(p.purchases.reduce((n,r)=>n+r.amount_cents,0)!==p.totals_cents.spending)
      throw new Error("Historical purchase records do not reconcile to spending");
    for(const row of p.categories){
      if(p.purchases.filter(t=>t.category===row.name).reduce((n,t)=>n+t.amount_cents,0)!==row.value_cents)
        throw new Error("Historical category records do not reconcile: "+row.name);
    }
  }
  if(before.categories.reduce((n,r)=>n+r.value_cents,0)!==before.totals_cents.spending||
     after.categories.reduce((n,r)=>n+r.value_cents,0)!==after.totals_cents.spending)throw new Error("Category comparison does not reconcile to identified spending");
  const names=[...new Set([...prior.keys(),...current.keys()])];
  const change=name=>(current.get(name)||0)-(prior.get(name)||0);
  names.sort((a,b)=>Math.abs(change(b))-Math.abs(change(a))||a.localeCompare(b));
  $("flow-category-compare")._categories=names;
  const groups=CATEGORY_GROUPS.map(([group,color])=>{const cats=names.filter(n=>categoryGroup(n)===group);
    return {group,color,cats,values:[prior,current].map(m=>cats.reduce((n,c)=>n+(m.get(c)||0),0))};}).filter(g=>g.cats.length);
  groups.forEach(g=>g.diff=g.values[1]-g.values[0]);
  groups.sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff));
  const max=Math.max(1,...groups.flatMap(g=>g.values));
  const signed=v=>(v>0?"+":v<0?"−":"")+money0(Math.abs(v));
  const bar=(attrs,label,value,year,diff)=>`<button type="button" class="yoy-bar" ${attrs} data-spend-year="${year===0?2025:2026}" ${tipAttrs(label+" · "+(year===0?"2025":"2026")+" Jan–Sep",[["Spending",money(value)],["Change",signed(diff)]])} style="width:${Math.max(0,value)/max*100}%;background:${year===0?"#58a6ff":"#bc8cff"}"></button>`;
  const changeCell=diff=>`<span class="yoy-change ${diff>0?"yoy-up":diff<0?"yoy-down":""}">${esc(signed(diff))}</span>`;
  $("flow-category-compare").innerHTML=groups.map((g,gi)=>{
    const head=`<div class="yoy-row yoy-group"><button type="button" class="yoy-toggle" data-yoy-group="${gi}" aria-expanded="false"><span class="yoy-chev">▸</span><span class="dot" style="background:${g.color}"></span>${esc(g.group)}<span class="yoy-count">${g.cats.length}</span></button><div class="yoy-bars">${g.values.map((v,y)=>bar(`data-spend-group="${gi}"`,g.group,v,y,g.diff)).join("")}</div>${changeCell(g.diff)}</div>`;
    const rows=g.cats.map(name=>{const index=names.indexOf(name),values=[prior.get(name)||0,current.get(name)||0],diff=change(name);
      return `<div class="yoy-row yoy-child" data-yoy-parent="${gi}" hidden><button type="button" class="category-pick" data-spend-category="${index}" data-spend-year="both">${esc(name)}</button><div class="yoy-bars">${values.map((v,y)=>bar(`data-spend-category="${index}"`,name,v,y,diff)).join("")}</div>${changeCell(diff)}</div>`;}).join("");
    return head+rows;
  }).join("");
  $("flow-category-compare")._groups=groups;
  const total=after.totals_cents.spending-before.totals_cents.spending,share=before.totals_cents.spending?total/before.totals_cents.spending*100:0;
  const ups=groups.filter(g=>g.diff>0).slice(0,2),downs=groups.filter(g=>g.diff<0).slice(0,2);
  const list=rows=>rows.map(g=>`${g.group} (${signed(g.diff)})`).join(", ");
  set("flow-category-summary",`Spending ${total>=0?"up":"down"} ${Math.abs(share).toFixed(0)}% (${signed(total)}): ${money0(before.totals_cents.spending)} → ${money0(after.totals_cents.spending)}.`+
    (ups.length?` Biggest increases: ${list(ups)}.`:"")+(downs.length?` Biggest decreases: ${list(downs)}.`:""));
  set("flow-category-note","Same January–September months in both years, net of classified refunds. Groups are sorted by size of change; expand one to see its categories. Click a bar or category to see its dated transactions.");
}
function showCategoryTransactions(name,year,members=[name]){
  const periods=D.history_flows.periods;
  const selected=year==="both"?[periods["2025_matched"],periods["2026_matched"]]:
    [periods[year==="2025_full"?"2025_full":year==="2025"?"2025_matched":"2026_matched"]];
  const rows=selected.flatMap(p=>p.purchases.filter(t=>members.includes(t.category)).map(t=>({...t,year:p.year})));
  const expected=selected.reduce((n,p)=>n+p.categories.filter(r=>members.includes(r.name)).reduce((m,r)=>m+r.value_cents,0),0);
  if(rows.reduce((n,r)=>n+r.amount_cents,0)!==expected)
    throw new Error("Selected category detail does not reconcile: "+name);
  rows.sort((a,b)=>b.date.localeCompare(a.date)||a.provider.localeCompare(b.provider));
  const container=$("flow-category-detail");
  set("flow-detail-title",name+" · "+(year==="2025_full"?"2025 Jan-Dec":(year==="both"?"2025 and 2026":year)+" Jan-Sep"));
  set("flow-detail-note",`${rows.length} classified transaction${rows.length===1?"":"s"} · net ${money(expected)}. Positive amounts are charges; negative amounts are credits/refunds. Descriptions and classifications are from the collected exports; review tentative and unclassified entries. ${year==="2025_full"?"Full-year 2025 is not comparable to nine months of 2026.":"This is matched January-September even if the other period selector shows full-year 2025."}`);
  $("flow-detail-table").innerHTML=rows.length?tableHTMLRaw(["Year","Date","Provider / account","Description","Type","Classification","Net charge / credit","Source",""],rows.map(t=>[
    esc(String(t.year)),esc(t.date),esc(t.provider+" / "+t.account),esc(t.description),esc(t.kind),esc(t.confidence),esc(money(t.amount_cents)),esc(t.source+" · row "+t.source_row),editLink(t)
  ])):'<div class="empty">No classified purchases in this category for the selected year.</div>';
  container.hidden=false;
  $("flow-full-year").hidden=year==="2025_full";
  $("flow-full-year").dataset.category=name;
  $("flow-full-year")._members=members;
  $("flow-detail-title").focus();
}
function openCategory(event){
  const toggle=event.target instanceof Element?event.target.closest("[data-yoy-group]"):null;
  if(toggle){const open=toggle.getAttribute("aria-expanded")!=="true";toggle.setAttribute("aria-expanded",String(open));
    $("flow-category-compare").querySelectorAll(`[data-yoy-parent="${toggle.dataset.yoyGroup}"]`).forEach(row=>row.hidden=!open);return;}
  const groupBar=event.target instanceof Element?event.target.closest("[data-spend-group]"):null;
  if(groupBar){const g=$("flow-category-compare")._groups?.[Number(groupBar.dataset.spendGroup)],year=groupBar.dataset.spendYear;
    if(!g||!["2025","2026"].includes(year))throw new Error("Invalid spending group selection");
    hideTooltip();showCategoryTransactions(g.group,year,g.cats);return;}
  const target=event.target instanceof Element?event.target.closest("[data-spend-category]"):null;
  if(!target)return;
  const names=$("flow-category-compare")._categories;
  const name=names?.[Number(target.dataset.spendCategory)];
  const year=target.dataset.spendYear;
  if(!name||!["2025","2026","both"].includes(year))throw new Error("Invalid spending category selection");
  hideTooltip();
  showCategoryTransactions(name,year);
}
$("flow-category-compare").addEventListener("click",openCategory);
$("flow-full-year").addEventListener("click",event=>showCategoryTransactions(event.currentTarget.dataset.category,"2025_full",event.currentTarget._members));
function renderHistoricalFlows(){
  const history=D.history_flows;
  if(!history){set("flow-coverage","Historical exports have not been imported.");return;}
  const p=history.periods[$("flow-period").value],t=p.totals_cents,source=p.bank_sources,uses=p.bank_uses;
  set("flow-range",`January 1 to ${p.end}`);
  set("flow-spending",money(t.spending));set("flow-payroll",money(t.payroll_cash));
  set("flow-assets",money(t.asset_receipts));set("flow-unknown",money(p.unresolved_cents));
  set("flow-coverage",history.coverage.map(s=>"- "+s).join("\n"));
  $("flow-purchases").innerHTML=tableHTML(["Purchase channel","Net charges / credits"],[
    ["Credit-card charges",money(t.card_spending)],["Direct bank purchases",money(t.direct_spending)],
    ["Venmo purchases",money(t.app_spending)],["Identified total",money(t.spending)]]);
  $("flow-investment").innerHTML=tableHTML(["Investment account activity","Observed dollars","Transactions"],
    [...p.sofi_invest.rows.map(row=>["SoFi Invest: "+row.name,money(row.value_cents),String(row.count)]),
     ...p.fidelity.rows.map(row=>["Fidelity: "+row.name,money(row.value_cents),String(row.count)])]);
  set("flow-investment-note",p.sofi_invest.note+" "+p.fidelity.note+" Fidelity payouts matched to SoFi: "+
    p.fidelity.matched_bank_payouts.length+"; unmatched: "+(p.fidelity.unmatched_bank_payouts.length?
      p.fidelity.unmatched_bank_payouts.map(row=>row.date+" ("+money(row.amount_cents)+")").join(", "):"none")+".");
  $("flow-payroll-investments").innerHTML=p.payroll_investments?
    tableHTML(["Observed payroll/stock channel","Value"],p.payroll_investments.rows.map(row=>[row.name,money(row.value_cents)])):
    '<div class="empty">Year-specific payroll and stock channels are being reconciled; no zero is assumed.</div>';
  set("flow-payroll-investments-note",p.payroll_investments?.note||"No verified payroll investment allocation is available for this period.");
  set("flow-loan-evidence",p.loan_bill_match?`${p.loan_bill_match.matched_bank_debits} of ${p.loan_bill_match.bank_debits} captured bank loan debits match a Loan Servicer bill. ${p.loan_bill_match.note}`:
    "2026 loan split evidence is in the earlier canonical report; this history view counts the bank debit only, not a second servicer payment.");
  if(t.spending!==t.card_spending+t.direct_spending+t.app_spending)throw new Error("Historical spending channels do not reconcile");
  const a=history.periods["2025_matched"].totals_cents,b=history.periods["2026_matched"].totals_cents;
  $("flow-compare").innerHTML=tableHTML(["Matched Jan-Sep","2025","2026","Change"],[
    ["Identified spending","spending"],["Paycheck cash","payroll_cash"],
    ["Own-asset receipts","asset_receipts"],["Student loan payments","debt_service"],
    ["Bank net movement","bank_net_change"]].map(([name,key])=>{const before=key==="bank_net_change"?history.periods["2025_matched"].bank_net_change_cents:a[key],after=key==="bank_net_change"?history.periods["2026_matched"].bank_net_change_cents:b[key];return [name,money(before),money(after),money(after-before)];}));
  const old=history.periods["2025_matched"].months,now=history.periods["2026_matched"].months;
  if(old.length!==9||now.length!==9)throw new Error("Historical matched-month coverage is incomplete");
  renderCategoryComparison(history.periods["2025_matched"],history.periods["2026_matched"]);
  renderBudgetSankey();
  $("flow-monthly-table").innerHTML=tableHTML(["Month","2025 net identified spending","2026 net identified spending","Difference"],old.map((r,i)=>[
    r.month.slice(5),money(r.spending),money(now[i].spending),money(now[i].spending-r.spending)]));
  const chart=$("flow-monthly-chart"),w=Math.max(500,chart.clientWidth||1000),h=280,l=55,bottom=36,chartTop=20,max=Math.max(1,...old.map(r=>r.spending),...now.map(r=>r.spending));
  chart.setAttribute("viewBox",`0 0 ${w} ${h}`);let bars="";
  for(let i=0;i<9;i++){const center=l+(w-l-16)*(i+.5)/9;[[old[i],"2025","#58a6ff",-16],[now[i],"2026","#bc8cff",2]].forEach(([row,year,color,offset])=>{const height=Math.max(0,row.spending)/max*(h-chartTop-bottom);bars+=`<rect ${tipAttrs(year+" "+row.month.slice(5),[["Identified spending",money(row.spending)],["Difference from other year",money((year==="2026"?now[i].spending-old[i].spending:old[i].spending-now[i].spending))]])} x="${center+offset}" y="${h-bottom-height}" width="14" height="${height}" rx="2" fill="${color}"/>`;});bars+=`<text x="${center}" y="${h-10}" text-anchor="middle">${old[i].month.slice(5)}</text>`;}
  chart.innerHTML=bars;
  const total=source.reduce((n,r)=>n+r.value_cents,0);
  if(!total||total!==uses.reduce((n,r)=>n+r.value_cents,0))throw new Error("Historical bank Sankey does not balance");
  $("history-sankey").dataset.totalCents=String(total);
  // Same visual language as the budget flow: thin nodes, outside labels, curved filled ribbons.
  const top=44,pad=12,slot=30,NW=14,cx=493,lx=230,rx=756,usable=420;
  const scale=Math.min(...[source,uses].map(rows=>(usable-pad*(rows.length-1))/total));
  const centerTop=top,centerH=total*scale;
  let svg=`<text x="${lx+NW}" y="24" text-anchor="end">BANK RECEIPTS</text><text x="${cx+NW/2}" y="24" text-anchor="middle">OBSERVED BANK CASH</text><text x="${rx}" y="24">BANK USES</text>`;
  let maxY=centerTop+centerH;
  function side(rows,isSource){
    let cursor=top,offset=centerTop,out="";
    rows.forEach((r,i)=>{
      const size=Math.max(1.5,r.value_cents*scale),y=cursor+Math.max(0,(slot-size)/2),color=colors[i%colors.length],band=r.value_cents*scale;
      const tip=tipAttrs(r.name,[["Observed cash movement",money(r.value_cents)],["Share of bank cash",(r.value_cents/total*100).toFixed(1)+"%"],["Period",p.year+" through "+p.end]]);
      const x0=isSource?lx+NW:cx+NW,x1=isSource?cx:rx,m=(x0+x1)/2,a=isSource?y:offset,b=isSource?offset:y;
      out+=`<path ${tip} d="M${x0} ${a}C${m} ${a},${m} ${b},${x1} ${b}L${x1} ${b+band}C${m} ${b+band},${m} ${a+band},${x0} ${a+band}Z" fill="${color}" fill-opacity=".38"/>`;
      out+=`<rect ${tip} x="${isSource?lx:rx}" y="${y}" width="${NW}" height="${size}" rx="2" fill="${color}"/>`;
      const tx=isSource?lx-8:rx+NW+8,anchor=isSource?"end":"start",mid=y+size/2;
      out+=`<text x="${tx}" y="${mid-1}" text-anchor="${anchor}" font-weight="650" pointer-events="none">${esc(r.name.length>34?r.name.slice(0,32)+"…":r.name)}</text><text class="amt" x="${tx}" y="${mid+13}" text-anchor="${anchor}" pointer-events="none">${esc(money0(r.value_cents))} · ${(r.value_cents/total*100).toFixed(r.value_cents/total<.1?1:0)}%</text>`;
      cursor+=Math.max(size,slot)+pad;offset+=band;maxY=Math.max(maxY,cursor);
    });
    return out;
  }
  svg+=side(source,true)+side(uses,false);
  svg+=`<rect ${tipAttrs("Observed bank cash routed",[["Total including net change",money(total)],["Actual deposits",money(t.bank_inflows)],["Actual withdrawals",money(t.bank_outflows)]])} x="${cx}" y="${centerTop}" width="${NW}" height="${centerH}" rx="2" fill="#58a6ff"/><text x="${cx+NW/2}" y="${centerTop+centerH+18}" text-anchor="middle" font-weight="650">${esc(money0(total))}</text>`;
  $("history-sankey").setAttribute("viewBox",`0 0 1000 ${Math.max(maxY,centerTop+centerH+30)+10}`);
  $("history-sankey").innerHTML=svg;
  const length=Math.max(source.length,uses.length);
  $("flow-bank-breakdown").innerHTML=tableHTML(["Receipts / net draw","Amount","Uses / net increase","Amount"],Array.from({length},(_,i)=>[
    source[i]?.name||"",source[i]?money(source[i].value_cents):"",
    uses[i]?.name||"",uses[i]?money(uses[i].value_cents):""]));
}
function fundingMix(){
  const months=new Set(R.monthly.filter(r=>!r.partial).map(r=>r.month)),groups=new Map();
  D.transactions.filter(t=>D.bank_providers.includes(t.provider)&&t.status==="posted"&&t.amount_cents>0&&months.has(t.date.slice(0,7))).forEach(t=>{const name=t.kind==="income"?(t.category==="Payroll take-home"?"Paycheck cash":"Bank interest / bonuses"):t.kind==="asset_funding"?"Own-asset / stock-sale funding":t.kind==="internal_transfer"?"Own-bank transfer legs":"Unclassified bank receipts";groups.set(name,(groups.get(name)||0)+t.amount_cents);});
  const rows=[...groups].sort((a,b)=>b[1]-a[1]).map(([name,value])=>({name,value_cents:value}));
  ring("funding-ring","funding-key",rows,"Bank cash received");
  const expected=sum(R.monthly.filter(r=>!r.partial),"bank_inflows_cents");
  if(rows.reduce((n,r)=>n+r.value_cents,0)!==expected)throw new Error("Bank funding chart does not match actual inflows");
}
function renderScenarios(){
  const model=D.scenario_model,raw=$("scenario-monthly").value,years=Number($("scenario-years").value),amount=Number(raw);
  const clear=message=>{set("scenario-status",message);$("scenario-chart").innerHTML="";$("scenario-chart")._hoverSeries=null;$("scenario-table").innerHTML="";hideTooltip();};
  if(!model.enabled){clear(model.reason);return;}
  if(!raw){clear("Enter a hypothetical amount, or explicitly try no new additions. No savings amount has been assumed.");return;}
  if(!Number.isFinite(amount)||amount<0||!Number.isInteger(years)||years<1||years>model.max_years){clear(`Use a nonnegative amount and 1-${model.max_years} whole years.`);return;}
  const monthly=Math.round(amount*100),series=model.series.map(s=>({rate:s.return_percent,values:s.points.slice(0,years+1).map(p=>Math.round(p.baseline_cents+monthly*p.monthly_contribution_factor))}));
  if(series.some(s=>s.values.some(v=>!Number.isSafeInteger(v)))){clear("The entered amount is too large to model safely.");return;}
  set("scenario-status",`Hypothetical only: ${money(monthly)} net new invested additions/month, ${years} years. Not your approved plan.`);
  const w=Math.max(420,$("scenario-chart").clientWidth||1000),h=310,l=66,r=22,t=25,b=44;
  $("scenario-chart").setAttribute("viewBox",`0 0 ${w} ${h}`);
  const all=series.flatMap(s=>s.values);if(P.goal_cents!==null)all.push(P.goal_cents);
  const low=Math.min(0,...all),high=Math.max(1,...all),x=year=>l+year/years*(w-l-r),y=value=>t+(high-value)/(high-low)*(h-t-b);let svg='';
  for(let i=0;i<=4;i++){const value=low+(high-low)*i/4,py=y(value);svg+=`<line x1="${l}" y1="${py}" x2="${w-r}" y2="${py}" stroke="#30363d"/><text x="${l-8}" y="${py+4}" text-anchor="end">${esc(compact(value))}</text>`;}
  if(P.goal_cents!==null)svg+=`<line x1="${l}" y1="${y(P.goal_cents)}" x2="${w-r}" y2="${y(P.goal_cents)}" stroke="#d29922" stroke-dasharray="6 5"><title>Recorded goal: ${esc(money(P.goal_cents))}</title></line>`;
  series.forEach((s,i)=>{const color=["#8b949e","#58a6ff","#3fb950"][i];svg+=`<polyline ${tipAttrs(s.rate+"% assumed-return series",[["Horizon",years+" years"],["Modeled net worth",money(s.values.at(-1))]])} points="${s.values.map((v,j)=>`${x(j)},${y(v)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="3"/>`;s.values.forEach((v,j)=>svg+=`<circle ${tipAttrs("Hypothetical year "+j,[[s.rate+"% assumed return",money(v)]])} cx="${x(j)}" cy="${y(v)}" r="4" fill="${color}"/>`);});
  for(let i=0;i<=years;i++)svg+=`<text x="${x(i)}" y="${h-15}" text-anchor="middle">${i===0?"Now":"+"+i+"y"}</text>`;
  $("scenario-chart").innerHTML=svg;
  $("scenario-chart")._hoverSeries={series,years,width:w,height:h,left:l,right:r,top:t,bottom:b};
  $("scenario-table").innerHTML=tableHTML(["Assumed return","Modeled net worth at horizon","Recorded-goal gap"],series.map(s=>{const end=s.values.at(-1);return [s.rate+"%",money(end),P.goal_cents===null?"No goal recorded":money(P.goal_cents-end)];}));
}
function investmentChart(){
  const model=D.investment_flows,w=Math.max(420,$("investment-flow-chart").clientWidth||1000),h=230,left=24,right=24;
  $("investment-flow-chart").setAttribute("viewBox",`0 0 ${w} ${h}`);
  const spending=model.spending_average_cents,total=model.comparison_total_cents,max=Math.max(1,spending||0,total||0),scale=value=>value/max*(w-left-right);
  let svg=`<text x="${left}" y="28">Identified spending</text><text x="${w-right}" y="28" text-anchor="end">${esc(money(spending))}/mo</text>`;
  if(spending!==null)svg+=`<rect ${tipAttrs("Identified spending",[["Monthly average",money(spending)],["Period",model.spending_period]])} x="${left}" y="43" width="${scale(Math.max(0,spending))}" height="35" rx="3" fill="#58a6ff"/>`;
  svg+=`<text x="${left}" y="123">Investment inflows (before sales)</text><text x="${w-right}" y="123" text-anchor="end">${total===null?"Incomplete inputs":esc(money(total))+"/mo"}</text>`;
  if(total!==null){let offset=left;model.components.forEach(row=>{const width=scale(row.value_cents);svg+=`<rect ${tipAttrs(row.name,[["Monthly amount",money(row.value_cents)],["Basis",row.period],["Retention","Before subsequent sales/withdrawals"]])} x="${offset}" y="138" width="${width}" height="35" fill="${row.color}"/>`;offset+=width;});}
  else svg+=`<text x="${left}" y="161" style="fill:var(--muted)">Verified payroll, stock export and complete spending months required.</text>`;
  for(let i=0;i<=4;i++){const x=left+(w-left-right)*i/4;svg+=`<text x="${x}" y="214" text-anchor="${i===0?"start":i===4?"end":"middle"}" style="fill:var(--muted)">${esc(compact(max*i/4))}</text>`;}
  $("investment-flow-chart").innerHTML=svg;
}
function rsuPrice(){
  const raw=$("rsu-price").value,value=Number(raw),price=Math.round(value*100),shares=Number(D.investment_flows.rsu_outlook?.all_remaining_shares||0);
  return raw&&Number.isFinite(value)&&price>0&&Number.isSafeInteger(price)&&Number.isSafeInteger(Math.round(shares*price))?price:null;
}
function renderRSUs(){
  hideTooltip();const model=D.investment_flows.rsu_outlook,stock=D.stock;
  if(!model||!stock){set("rsu-upcoming-shares","Schedule not imported");set("rsu-upcoming-window","");set("rsu-upcoming-value","");set("rsu-next-vest","");set("rsu-source-note","No verified RSU export saved.");set("rsu-price-note","");$("rsu-vesting-chart").innerHTML="";$("rsu-schedule-table").innerHTML="";$("rsu-history-table").innerHTML="";return;}
  const price=rsuPrice(),gross=shares=>{if(price===null)return null;const value=Math.round(Number(shares)*price);return Number.isSafeInteger(value)?value:null;};
  set("rsu-upcoming-shares",`${model.next_12_month_shares} shares scheduled / next 12 months`);
  set("rsu-upcoming-window",`${model.months[0].month} to ${model.months.at(-1).month}; ${model.all_remaining_shares} total remaining shares`);
  const estimate=gross(model.next_12_month_shares);set("rsu-upcoming-value",estimate===null?"Gross value not modeled":`${money(estimate)} illustrative / before taxes`);
  set("rsu-next-vest",model.next_vest?`Next scheduled vest: ${model.next_vest.date}, ${model.next_vest.shares} shares`:"No remaining scheduled vests");
  set("rsu-source-note",`${stock.symbol} awards, export observed ${stock.as_of}. Actual vest transactions reconcile to grant totals; a vest date can differ from the processing date.`);
  set("rsu-price-note",price===null?"Enter a positive, safely representable share price to illustrate gross values. Shares remain visible.":`Using ${money(price)}/share. Initial reference: ${money(stock.reference_price_cents)} at the last recorded vest on ${stock.reference_price_date}, not today's price.`);
  const w=Math.max(420,$("rsu-vesting-chart").clientWidth||1000),h=260,left=42,right=16,top=24,bottom=50,maximum=Math.max(1,...model.months.map(row=>Number(row.shares))),step=(w-left-right)/12,bw=step*.55;
  $("rsu-vesting-chart").setAttribute("viewBox",`0 0 ${w} ${h}`);let svg="";
  for(let i=0;i<=4;i++){const value=maximum*i/4,y=top+(h-top-bottom)*(1-i/4);svg+=`<line x1="${left}" y1="${y}" x2="${w-right}" y2="${y}" stroke="#30363d"/><text x="${left-7}" y="${y+4}" text-anchor="end">${value.toFixed(0)}</text>`;}
  model.months.forEach((row,i)=>{const center=left+step*(i+.5),height=Number(row.shares)/maximum*(h-top-bottom);if(height>0)svg+=`<rect ${tipAttrs("Scheduled RSUs: "+row.month,[["Gross shares",row.shares],["Illustrative gross value",money(gross(row.shares))],["Price",price===null?"Not modeled":money(price)+" / share"],["Status","Unvested; future taxes and retention unknown"]])} x="${center-bw/2}" y="${h-bottom-height}" width="${bw}" height="${height}" rx="3" fill="#bc8cff"/>`;svg+=`<text x="${center}" y="${h-25}" text-anchor="middle">${row.month.slice(5)}</text><text x="${center}" y="${h-9}" text-anchor="middle" font-size="9" style="fill:var(--muted)">${i===0||row.month.endsWith("-01")?row.month.slice(0,4):""}</text>`;});
  $("rsu-vesting-chart").innerHTML=svg;
  $("rsu-schedule-table").innerHTML=tableHTML(["Scheduled date","Award(s)","Gross shares","Illustrative pre-tax value"],model.vests.map(row=>[row.date,row.grants.join(" / "),row.shares,money(gross(row.shares))]));
  $("rsu-history-table").innerHTML=tableHTML(["Collected month","Gross vest compensation","Recorded withholding","Net delivery value"],R.monthly.map(row=>{const actual=stock.transactions.filter(t=>t.date.slice(0,7)===row.month);return [row.month+(row.partial?" (partial)":""),money(sum(actual,"gross_cents")),money(sum(actual,"withholding_cents")),money(sum(actual,"net_delivery_value_cents"))];}));
}

let plannerState={month:null,account:"all",category:null,mode:"spending",showAll:false};
function plannerMonths(){return [...(R.monthly||[])].sort((a,b)=>b.month.localeCompare(a.month));}
function plannerTx(month=plannerState.month,account=plannerState.account){return (D.transactions||[]).filter(t=>["posted","uncleared"].includes(t.status)&&!t.duplicate_of&&(D.consumption_kinds||[]).includes(t.kind)&&t.date.slice(0,7)===month&&(account==="all"||`${t.provider} / ${t.account}`===account));}
function plannerMonthSpending(month,account=plannerState.account){return plannerTx(month,account).reduce((n,t)=>n-t.amount_cents,0);}
function defaultPlannerMonth(account=plannerState.account){const found=plannerMonths().find(row=>plannerMonthSpending(row.month,account)>0);return found?.month||plannerMonths()[0]?.month||null;}
function plannerCategories(month=plannerState.month,account=plannerState.account){const groups=new Map();plannerTx(month,account).forEach(t=>groups.set(t.category,(groups.get(t.category)||0)-t.amount_cents));return [...groups].map(([name,value_cents])=>({name,value_cents,color:categoryColor(name)})).filter(r=>r.value_cents!==0).sort((a,b)=>b.value_cents-a.value_cents||a.name.localeCompare(b.name));}
function closedAverage(){const closed=(R.monthly||[]).filter(r=>!r.partial&&r.month<plannerState.month).slice(-6);return closed.length?Math.round(closed.reduce((n,r)=>n+plannerTx(r.month).filter(t=>t.status==="posted").reduce((n,t)=>n-t.amount_cents,0),0)/closed.length):null;}
function identifiedPay(row){return row.payroll_cents>0?row.payroll_cents:null;}
function postedMonthRow(row){return {...row,spending_cents:plannerTx(row.month).filter(t=>t.status==="posted").reduce((n,t)=>n-t.amount_cents,0)};}
function monthRow(month){return (R.monthly||[]).find(r=>r.month===month)||{};}
function renderPlannerControls(){
  const months=plannerMonths(); if(!months.length)return;
  const monthSelect=$("spend-month"), accountSelect=$("spend-account");
  if(accountSelect.options.length===1){const accounts=[...new Set((D.transactions||[]).map(t=>`${t.provider} / ${t.account}`).filter(Boolean))].sort();accounts.forEach(name=>{const option=document.createElement("option");option.value=name;option.textContent=name;accountSelect.append(option);});}
  if(!monthSelect.options.length){months.forEach(row=>{const option=document.createElement("option");option.value=row.month;option.textContent=shortMonth(row.month)+" "+row.month.slice(0,4)+(row.partial?" · so far":"");monthSelect.append(option);});plannerState.month=defaultPlannerMonth();}
  monthSelect.value=plannerState.month;accountSelect.value=plannerState.account;
}
function selectPlannerMonth(month){plannerState.month=month;plannerState.category=null;plannerState.showAll=false;$("spend-month").value=month;renderPlanner();}
function renderSpendBars(){
  const phone=matchMedia("(max-width:650px)").matches,months=[...(R.monthly||[])].slice(phone?-6:-8).map(postedMonthRow), closedAvg=closedAverage(), w=Math.max(240,$("spend-bars").clientWidth||760),h=284,l=12,r=52,t=24,b=48;
  const max=Math.max(1,closedAvg||0,...months.flatMap(row=>[row.spending_cents,HIDE||plannerState.account!=="all"?0:row.payroll_cents||0]));const y=v=>t+(max-v)/max*(h-t-b);const x=i=>l+(w-l-r)*(i+.5)/Math.max(1,months.length);
  $("spend-bars").setAttribute("viewBox",`0 0 ${w} ${h}`);let svg="";
  for(let i=0;i<=4;i++){const value=max*i/4,py=y(value);svg+=`<line x1="${l}" y1="${py}" x2="${w-r}" y2="${py}" stroke="#22305a"/><text x="${w-r+8}" y="${py+4}">${esc(compact(value))}</text>`;}
  if(closedAvg!==null){const py=y(closedAvg);svg+=`<line x1="${l}" y1="${py}" x2="${w-r}" y2="${py}" stroke="#f2b84b" stroke-dasharray="6 6"/>`;}
  const bw=Math.min(48,(w-l-r)/Math.max(1,months.length)*.5);
  months.forEach((row,i)=>{const cx=x(i),selected=row.month===plannerState.month,bh=Math.max(0,h-b-y(row.spending_cents)),pay=plannerState.account==="all"?identifiedPay(row):null;const tip=tipAttrs(monthName(row.month)+(row.partial?" so far":""),[["Spending",money(row.spending_cents)],["Closed-month average",closedAvg===null?"Unknown":money(closedAvg)],["Net pay",pay===null?"Not identified":money(pay)],["Gap",pay===null?"Not established":money(pay-row.spending_cents)]]);svg+=`<rect ${tip} role="button" data-planner-month="${esc(row.month)}" tabindex="0" aria-label="Select ${esc(monthName(row.month))}, spending ${esc(money0(row.spending_cents))}" x="${cx-bw/2}" y="${y(row.spending_cents)}" width="${bw}" height="${bh}" rx="9" fill="${selected?"#6aa5ff":"#3f7fd8"}" opacity="${row.partial?.72:1}"/>`;if(pay!==null&&!HIDE){const py=y(pay),tickW=bw+8,tickX=cx-tickW/2,dash=row.partial?' stroke-dasharray="5 4"':'';svg+=`<rect ${tip} x="${tickX}" y="${py-2.5}" width="${tickW}" height="5" rx="3" fill="#071022" opacity=".78"/><line ${tip} x1="${tickX+1.5}" x2="${tickX+tickW-1.5}" y1="${py}" y2="${py}" stroke="#3ecf8e" stroke-width="3" stroke-linecap="round"${dash}/>`;}if(selected)svg+=`<line x1="${cx-bw/2}" x2="${cx+bw/2}" y1="${h-28}" y2="${h-28}" stroke="#6aa5ff" stroke-width="4" stroke-linecap="round"/>`;svg+=`<text x="${cx}" y="${h-12}" text-anchor="middle" class="chart-label">${esc(shortMonth(row.month))}</text>`;});
  $("spend-bars").innerHTML=svg;
  $("spend-bars").querySelectorAll("[data-planner-month]").forEach(el=>{el.addEventListener("click",()=>selectPlannerMonth(el.dataset.plannerMonth));el.addEventListener("keydown",ev=>{if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();selectPlannerMonth(el.dataset.plannerMonth);}});});
  const row=postedMonthRow(monthRow(plannerState.month)),pay=plannerState.account==="all"?identifiedPay(row):null;$("spend-bars-legend").innerHTML=`<span><i class="dot" style="background:#6aa5ff"></i>Posted ${esc(money0(row.spending_cents||0))}</span><span><i class="dot" style="background:#f2b84b"></i>Closed-month average ${esc(closedAvg===null?"Unknown":money0(closedAvg))}</span>${plannerState.account==="all"?`<span><i class="dot" style="background:#3ecf8e"></i>Net pay ${esc(pay===null?"not identified":money0(pay))}</span>`:""}`;
  $("spend-bars-table").innerHTML=tableHTML(["Month","Posted spending","Closed-month average","Net pay","Gap"],months.map(r=>{const pay=plannerState.account==="all"?identifiedPay(r):null;return [r.month+(r.partial?" (so far)":""),money(r.spending_cents),closedAvg===null?"Unknown":money(closedAvg),pay===null?"Not identified":money(pay),pay===null?"Not established":money(pay-r.spending_cents)];}));
}
function renderSpendDonut(rows){
  const positive=rows.filter(r=>r.value_cents>0),total=sum(positive,"value_cents"),card=$("spend-category-card");card.classList.toggle("spend-empty",!positive.length);$("spend-drill").hidden=true;card.querySelector(".donut-layout").classList.remove("drilling");
  if(!positive.length){$("spend-donut").innerHTML='<text x="130" y="126" text-anchor="middle">No spending</text><text x="130" y="146" text-anchor="middle" font-size="11" style="fill:var(--muted)">Choose another month or account</text>';$("spend-category-list").innerHTML='<div class="empty">No categorized spending for this filter.</div>';$("spend-show-cats").hidden=true;return;}
  if(!plannerState.category||!positive.some(r=>r.name===plannerState.category))plannerState.category=positive[0].name;
  const point=(radius,angle)=>[130+radius*Math.cos(angle),130+radius*Math.sin(angle)].join(" ");let angle=-Math.PI/2,svg='<circle cx="130" cy="130" r="96" fill="none" stroke="#0c1530" stroke-width="30"/>';
  positive.forEach(r=>{const span=r.value_cents/total*Math.PI*2,gap=Math.min(.018,span/5),start=angle+gap,end=angle+span-gap,large=end-start>Math.PI?1:0,selected=r.name===plannerState.category,outer=selected?118:113,inner=selected?79:83;let path;if(end-start>=Math.PI*2-1e-6){path=`M ${point(outer,start)} A ${outer} ${outer} 0 1 1 ${point(outer,start+Math.PI)} A ${outer} ${outer} 0 1 1 ${point(outer,end)} L ${point(inner,end)} A ${inner} ${inner} 0 1 0 ${point(inner,start+Math.PI)} A ${inner} ${inner} 0 1 0 ${point(inner,start)} Z`;}else{path=`M ${point(outer,start)} A ${outer} ${outer} 0 ${large} 1 ${point(outer,end)} L ${point(inner,end)} A ${inner} ${inner} 0 ${large} 0 ${point(inner,start)} Z`;}svg+=`<path d="${path}" fill="${r.color}" opacity="${selected?1:.82}" data-cat="${esc(r.name)}" tabindex="0" role="button" aria-label="${esc(r.name+", "+money0(r.value_cents)+", "+(r.value_cents/total*100).toFixed(1)+" percent")}" ${tipAttrs(r.name,[["Amount",money(r.value_cents)],["Share",(r.value_cents/total*100).toFixed(1)+"%"]])}/>`;angle+=span;});
  const selected=positive.find(r=>r.name===plannerState.category);svg+=`<g class="donut-center" data-open-drill="1" tabindex="0" role="button" aria-label="Open ${esc(selected.name)} transactions"><text id="spend-donut-name" x="130" y="113" text-anchor="middle" font-size="12" style="fill:var(--muted)">${esc(selected.name.length>20?selected.name.slice(0,18)+"…":selected.name)} ›</text><text id="spend-donut-amount" x="130" y="140" text-anchor="middle" font-size="25" font-weight="680">${esc(money0(selected.value_cents))}</text><text id="spend-donut-share" x="130" y="161" text-anchor="middle" font-size="11" style="fill:var(--muted)">${(selected.value_cents/total*100).toFixed(1)}% of spending</text></g>`;
  $("spend-donut").innerHTML=svg;
  $("spend-donut").querySelectorAll("[data-cat]").forEach(el=>{el.addEventListener("click",()=>{plannerState.category=el.dataset.cat;renderPlanner();});el.addEventListener("keydown",ev=>{if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();plannerState.category=el.dataset.cat;renderPlanner();}});});
  $("spend-donut").querySelector("[data-open-drill]").addEventListener("click",openSpendDrill);$("spend-donut").querySelector("[data-open-drill]").addEventListener("keydown",ev=>{if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();openSpendDrill();}});
  const visible=plannerState.showAll?positive:positive.slice(0,8);$("spend-category-list").innerHTML=visible.map(r=>`<button type="button" class="cat-row" data-cat="${esc(r.name)}" aria-selected="${r.name===plannerState.category}"><i class="dot" style="background:${r.color}"></i><span>${esc(r.name)}<span class="cat-meta">${(r.value_cents/total*100).toFixed(1)}% of total</span></span><strong>${esc(money0(r.value_cents))}</strong><span class="chev">›</span></button>`).join("");
  const show=$("spend-show-cats");show.hidden=positive.length<=8||plannerState.showAll;show.textContent=`Show all ${positive.length} categories`;show.onclick=()=>{plannerState.showAll=true;renderPlanner();};
  $("spend-category-list").querySelectorAll(".cat-row").forEach(btn=>btn.addEventListener("click",()=>{plannerState.category=btn.dataset.cat;openSpendDrill();}));
}
function openSpendDrill(){const name=plannerState.category,rows=plannerTx().filter(t=>t.category===name).sort((a,b)=>b.date.localeCompare(a.date)||a.description.localeCompare(b.description));$("spend-drill").hidden=false;$("spend-category-card").querySelector(".donut-layout").classList.add("drilling");$("spend-category-list").innerHTML="";$("spend-show-cats").hidden=true;set("spend-drill-title",`${name} · ${monthName(plannerState.month)}`);$("spend-drill-table").innerHTML=tableHTMLRaw(["Date","Description","Account","Amount",""],rows.map(t=>[esc(t.date),esc(t.description),esc(`${t.provider} / ${t.account}`),esc(money(-t.amount_cents)),editLink(t)]));$("spend-drill-cards").innerHTML=rows.map(t=>`<div class="tx-card"><strong>${esc(t.description)}</strong><strong class="num ${-t.amount_cents<0?"good":""}">${esc(money(-t.amount_cents))}</strong><span class="note">${esc(t.date)} · ${esc(t.provider)} / ${esc(t.account)}</span>${editLink(t)}</div>`).join("");$("spend-drill").scrollIntoView({block:"nearest"});}
function renderAverageMode(rows){
  if(monthRow(plannerState.month).partial){$("planner-average-view").innerHTML='<div class="empty">This month is still in progress. Choose a complete month to compare with prior full months.</div>';return;}
  const closed=(R.monthly||[]).filter(r=>!r.partial&&r.month<plannerState.month).slice(-6).map(r=>r.month);
  if(!closed.length||plannerTx().some(t=>t.status==="uncleared")){$("planner-average-view").innerHTML='<div class="empty">Comparison needs prior complete months and settled purchases.</div>';return;}
  const totalByCat=new Map();closed.forEach(m=>plannerCategories(m,plannerState.account).forEach(r=>totalByCat.set(r.name,(totalByCat.get(r.name)||0)+r.value_cents)));const selected=new Map(rows.map(r=>[r.name,r]));const names=[...new Set([...totalByCat.keys(),...selected.keys()])].sort((a,b)=>(selected.get(b)?.value_cents||0)-(selected.get(a)?.value_cents||0));
  $("planner-average-view").innerHTML=names.length?names.map(name=>{const value=selected.get(name)?.value_cents||0,avg=closed.length?Math.round((totalByCat.get(name)||0)/closed.length):0,ratio=avg>0?value/avg:(value>0?1.5:0),color=ratio<=1?"#3ecf8e":ratio<=1.2?"#f2b84b":"#ff6b6b";return `<div class="avg-row"><strong>${esc(name)}</strong><span class="num ${ratio<=1?"good":ratio<=1.2?"warning":"bad"}">${esc(money0(value))} vs ${esc(money0(avg))}</span><div class="avg-track"><div class="avg-fill" style="width:${Math.min(100,ratio*100)}%;background:${color}"></div></div></div>`;}).join(""):'<div class="empty">No closed-month average available for this filter.</div>';
}
function renderUpcoming(){const rows=[...(D.control_center?.bills||[]).map(r=>({date:r.date,name:r.label,amount:money(r.value_cents),status:r.status,type:"Bill"})),...(D.control_center?.stock_events||[]).map(r=>({date:r.date,name:r.label,amount:r.shares?`${r.shares} shares`:money(r.value_cents),status:r.state,type:r.kind.replaceAll("_"," ")}))].sort((a,b)=>a.date.localeCompare(b.date)).slice(0,6);$("upcoming-list").innerHTML=rows.length?rows.map(r=>`<div class="upcoming-item"><div class="date-chip">${esc(new Date(r.date+"T00:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric"}))}</div><div class="upcoming-body"><strong>${esc(r.name)}</strong><div class="note">${esc(r.type)} · ${esc(r.amount)}</div><span class="tag">${esc(r.status||"Review")}</span></div></div>`).join(""):'<div class="empty">No upcoming references saved.</div>';}
function renderTopMerchants(){const groups=new Map();plannerTx().forEach(t=>{const k=(t.description||"").trim();const g=groups.get(k)||{name:k,cents:0,count:0};g.cents-=t.amount_cents;g.count++;groups.set(k,g);});const rows=[...groups.values()].filter(g=>g.cents>0).sort((a,b)=>b.cents-a.cents).slice(0,5);$("spend-merchants").innerHTML=rows.length?rows.map(g=>`<div class="merchant-row"><span title="${esc(g.name)}">${esc(g.name)}</span><span class="note">${g.count}×</span><strong>${esc(money0(g.cents))}</strong></div>`).join(""):'<div class="note">No spending yet this month.</div>';}
function renderPlanner(){
  renderPlannerControls(); if(!plannerState.month)return; const row={...monthRow(plannerState.month),spending_cents:plannerMonthSpending()},avg=closedAverage(),uncleared=plannerTx().filter(t=>t.status==="uncleared").reduce((n,t)=>n-t.amount_cents,0);
  set("spend-summary-label",monthName(plannerState.month)+(row.partial?" so far":" summary"));set("spend-headline",money0(row.spending_cents));set("spend-headline-caption",uncleared?`Includes ${money0(uncleared)} uncleared`:`Spent in ${shortMonth(plannerState.month)}`);$("spend-posted-caption").hidden=!D.activity?.uncleared_cents;
  const deltaBase=!row.partial&&!uncleared&&avg!==null?row.spending_cents-avg:null;const deltaText=row.partial?"Month in progress · full-month comparison paused":uncleared?"Includes entered purchases · comparison paused":deltaBase===null?"No prior complete months to compare":`${money0(Math.abs(deltaBase))} ${deltaBase<=0?"less than":"more than"} your prior closed-month average`;$("spend-delta").className="delta-line "+(deltaBase===null?"muted":deltaBase<=0?"good":"warning");set("spend-delta",deltaText);
  const pay=plannerState.account==="all"?identifiedPay(row):null,gap=pay===null?null:pay-row.spending_cents;set("spend-pay-context",plannerState.account!=="all"?"Selected account · personal spending":pay!==null?`Net pay ${money0(pay)} · Gap ${gap<0?"−":"+"}${money0(Math.abs(gap))}${row.partial?" · partial month":""}`:"Net pay not identified for this month.");
  const rows=plannerCategories();const reconciled=sum(rows,"value_cents");$("spend-planner").dataset.reconciled=String(reconciled===row.spending_cents);$("spend-planner").dataset.reconciledCents=String(reconciled-row.spending_cents);
  renderSpendBars();renderTopMerchants();renderSpendDonut(rows);renderAverageMode(rows);renderUpcoming();$("planner-donut-view").hidden=plannerState.mode!=="spending";$("planner-average-view").hidden=plannerState.mode!=="average";set("spend-donut-mode",plannerState.mode==="average"?"vs. 6-month average":"Selected month");
}
const nwState={mode:"nw",range:365};
function compactMoney(v){const a=Math.abs(v/100);return (v<0?"−":"")+"$"+(a>=1e6?(a/1e6).toFixed(2)+"M":a>=1e3?(a/1e3).toFixed(a>=1e5?0:1)+"K":a.toFixed(0));}
function nwSeries(){const N=D.net_worth_series;if(!N)return [];const rec=(N.recorded||[]).filter(r=>r.net_worth_cents!==null);
  // Net worth never uses the transaction walk-back alone: it cannot see investment growth or RSU vests.
  if(nwState.mode==="nw"&&N.reconstructed){const first=rec.length?rec[0].date:"9999-12-31";return [...N.reconstructed.points.filter(q=>q[0]<first).map(q=>({date:q[0],v:q[1],est:true})),...rec.map(r=>({date:r.date,v:r.net_worth_cents,est:false}))];}
  if(nwState.mode==="nw"){const byDate={};(N.manual||[]).filter(m=>m.net_worth_cents!==null).forEach(m=>byDate[m.date]={date:m.date,v:m.net_worth_cents,est:false});rec.forEach(r=>byDate[r.date]={date:r.date,v:r.net_worth_cents,est:false});return Object.values(byDate).sort((a,b)=>a.date<b.date?-1:1);}
  const cash=rec.filter(r=>r.cards_cents!==null),first=cash.length?cash[0].date:"9999-12-31";
  const est=((N.estimated||{}).points||[]).filter(q=>q[0]<first&&q[3]!==null).map(q=>({date:q[0],v:q[2]-q[3],est:true}));
  return [...est,...cash.map(r=>({date:r.date,v:r.cash_cents-r.cards_cents,est:false}))];}
function renderNetWorthTrend(){const svg=$("nw-trend");if(!svg)return;const N=D.net_worth_series||{},all=nwSeries();
  document.querySelectorAll("[data-nw-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.nwMode===nwState.mode)));document.querySelectorAll("[data-nw-range]").forEach(b=>b.setAttribute("aria-pressed",String(Number(b.dataset.nwRange)===nwState.range)));
  set("nw-trend-label",nwState.mode==="nw"?"Net worth":"Cash minus card debt");
  const E=N.estimated,nwMode=nwState.mode==="nw",RC=N.reconstructed;$("nw-legend-est").hidden=nwMode&&!RC;set("nw-legend-est-text",nwMode?"Reconstructed from statements, trades and prices":"Estimated from transactions");
  set("nw-trend-note",nwMode&&RC?`Dashed line: investment accounts rebuilt day by day from statements, trade history and public closing prices since ${RC.start}, checked against statement balances; student loans from payment history; cash and cards walked back through transactions. Crypto, ESPP and small balances are held at today's value. Solid line: recorded by Atlas after each sync. Dots: manual snapshots.`:nwMode?"Only real observations: manual snapshots plus one point recorded by Atlas each day. Past net worth is not estimated, because transactions cannot show investment growth or RSU vests.":(E?`Dashed line: today's cash and card balances walked back through posted bank and card transactions since ${E.start}.${(E.late_accounts||[]).length?" History starts later for: "+E.late_accounts.join(", ")+".":""} `:"")+"Solid line: recorded by Atlas after each sync.");
  if(all.length<2){svg.innerHTML=`<text x="450" y="130" text-anchor="middle">History will appear after the next daily sync.</text>`;set("nw-trend-value",all.length?money0(all[0].v):"Unknown");set("nw-trend-change","");return;}
  const lastDate=all[all.length-1].date,cut=nwState.range?new Date(Date.parse(lastDate)-nwState.range*864e5).toISOString().slice(0,10):"",pts=all.filter(q=>q.date>=cut);
  const w=Math.max(320,Math.round(svg.getBoundingClientRect().width)||900),h=Math.round(Math.min(300,Math.max(200,w*.3))),L=6,R=58,T=14,B=26;svg.setAttribute("viewBox",`0 0 ${w} ${h}`);
  let lo=Math.min(...pts.map(q=>q.v)),hi=Math.max(...pts.map(q=>q.v));const pad=(hi-lo)*.12||Math.max(100,Math.abs(hi)*.02);lo-=pad;hi+=pad;
  const t0=Date.parse(pts[0].date),t1=Math.max(t0+1,Date.parse(pts[pts.length-1].date)),X=d=>L+(Date.parse(d)-t0)/(t1-t0)*(w-L-R),Y=v=>T+(hi-v)/(hi-lo)*(h-T-B);
  const change=pts[pts.length-1].v-pts[0].v,up=change>=0,color=up?"var(--green)":"var(--red)";
  const raw=(hi-lo)/4,mag=10**Math.floor(Math.log10(raw));let step=[1,2,2.5,5,10].map(m=>m*mag).find(m=>m>=raw),g="";while(Math.floor(hi/step)-Math.ceil(lo/step)<2)step/=2;for(let v=Math.ceil(lo/step)*step;v<=hi;v+=step){const y=Y(v);g+=`<line x1="${L}" x2="${w-R}" y1="${y}" y2="${y}" stroke="#22305a"/><text x="${w-R+8}" y="${y+4}">${esc(compactMoney(v))}</text>`;}
  const ticks=Math.min(6,Math.max(2,Math.floor(w/150)));for(let i=0;i<ticks;i++){const q=pts[Math.round(i*(pts.length-1)/(ticks-1))],x=X(q.date),d=new Date(q.date+"T00:00:00");g+=`<text x="${x}" y="${h-6}" text-anchor="${i===0?"start":i===ticks-1?"end":"middle"}">${esc(d.toLocaleDateString("en-US",{month:"short",year:"2-digit"}))}</text>`;}
  const line=a=>a.map((q,i)=>`${i?"L":"M"}${X(q.date).toFixed(1)},${Y(q.v).toFixed(1)}`).join("");const est=pts.filter(q=>q.est),rec=pts.filter(q=>!q.est);if(est.length&&rec.length)est.push(rec[0]);
  const area=`${line(pts)}L${X(pts[pts.length-1].date).toFixed(1)},${h-B}L${X(pts[0].date).toFixed(1)},${h-B}Z`;
  const manual=nwState.mode==="nw"?(N.manual||[]).filter(m=>m.date>=pts[0].date&&m.date<=lastDate).map(m=>`<circle cx="${X(m.date)}" cy="${Y(m.net_worth_cents)}" r="4.5" fill="var(--amber)" stroke="#0a1228" stroke-width="2"/>`).join(""):"";
  svg.innerHTML=`<defs><linearGradient id="nw-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${up?"#3fb950":"#f85149"}" stop-opacity=".22"/><stop offset="1" stop-color="${up?"#3fb950":"#f85149"}" stop-opacity="0"/></linearGradient></defs>${g}<path d="${area}" fill="url(#nw-fill)"/>${est.length>1?`<path d="${line(est)}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="5 4" opacity=".85"/>`:""}${rec.length>1?`<path d="${line(rec)}" fill="none" stroke="${color}" stroke-width="2.5"/>`:""}${rec.length===1?`<circle cx="${X(rec[0].date)}" cy="${Y(rec[0].v)}" r="4" fill="${color}"/>`:""}${manual}<line id="nw-cross" y1="${T}" y2="${h-B}" stroke="#8fa3cc" stroke-dasharray="3 3" visibility="hidden"/><circle id="nw-dot" r="5" fill="${color}" stroke="#0a1228" stroke-width="2" visibility="hidden"/><rect id="nw-hit" x="${L}" y="0" width="${w-L-R}" height="${h}" fill="transparent"/>`;
  const head=q=>{set("nw-trend-value",money0(q.v));const d=q.v-pts[0].v;$("nw-trend-change").className="delta-line "+(d>=0?"good":"bad");set("nw-trend-change",`${d>=0?"+":"−"}${money0(Math.abs(d))}${nwState.mode==="nw"&&pts[0].v>0?` (${(Math.abs(d)/pts[0].v*100).toFixed(1)}%)`:""} since ${new Date(pts[0].date+"T00:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})}${q===pts[pts.length-1]?"":" · "+new Date(q.date+"T00:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})+(q.est?" (estimated)":"")}`);};
  head(pts[pts.length-1]);const hit=$("nw-hit"),cross=$("nw-cross"),dot=$("nw-dot");
  const move=ev=>{const r=svg.getBoundingClientRect(),x=(ev.clientX-r.left)*w/r.width;let a=0,b=pts.length-1;while(b-a>1){const m=(a+b)>>1;if(X(pts[m].date)<x)a=m;else b=m;}const q=Math.abs(X(pts[a].date)-x)<Math.abs(X(pts[b].date)-x)?pts[a]:pts[b];cross.setAttribute("x1",X(q.date));cross.setAttribute("x2",X(q.date));cross.setAttribute("visibility","visible");dot.setAttribute("cx",X(q.date));dot.setAttribute("cy",Y(q.v));dot.setAttribute("visibility","visible");head(q);};
  hit.addEventListener("pointermove",move);hit.addEventListener("pointerdown",move);hit.addEventListener("pointerleave",()=>{cross.setAttribute("visibility","hidden");dot.setAttribute("visibility","hidden");head(pts[pts.length-1]);});}
document.querySelectorAll("[data-nw-mode]").forEach(b=>b.addEventListener("click",()=>{nwState.mode=b.dataset.nwMode;renderNetWorthTrend();}));document.querySelectorAll("[data-nw-range]").forEach(b=>b.addEventListener("click",()=>{nwState.range=Number(b.dataset.nwRange);renderNetWorthTrend();}));
function renderVisuals(view){
  if(view==="overview"){renderNetWorthTrend();}
  if(view==="history-flows"){renderHistoricalFlows();investmentChart();bankChart("overview-bank-chart",R.monthly.filter(r=>!r.partial));}
  if(view==="payroll")renderRSUs();
  if(view==="spending")renderSpending();
  if(view==="planning")renderScenarios();
}
function selectedMonths(){const value=$("period").value;return R.monthly.filter(r=>value==="all"||(value==="closed"?!r.partial:r.month===value));}
function renderSpending(){const months=selectedMonths(), keys=new Set(months.map(r=>r.month)),closed=months.filter(r=>!r.partial),tx=D.transactions.filter(t=>keys.has(t.date.slice(0,7))&&t.status==="posted"&&!t.duplicate_of&&D.consumption_kinds.includes(t.kind));set("period-spend",money(sum(months,"spending_cents")));set("period-average",closed.length?money(Math.round(sum(closed,"spending_cents")/closed.length)):"No full month");set("period-closed",`${closed.length} full month${closed.length===1?"":"s"} in selection`);set("period-unknown",money(sum(months,"unknown_outflows_cents")));set("period-funding",money(sum(months,"asset_funding_cents")));
const cats=new Map();tx.forEach(t=>{cats.set(t.category,(cats.get(t.category)||0)-t.amount_cents);});const cr=[...cats].sort((a,b)=>b[1]-a[1]);$("category-bars").innerHTML=barHTML(cr.map(([name,value])=>({name,value_cents:value})),Math.max(1,...cr.map(r=>r[1])));
$("monthly-table").innerHTML=tableHTML(["Month","Spending","Paycheck cash","Loans","Loan interest*","Extra taxes","Unknown outflows"],months.map(r=>[r.month+(r.partial?" (partial)":""),money(r.spending_cents),money(r.payroll_cents),money(r.debt_service_cents),money(r.debt_interest_cents),money(r.taxes_cents),money(r.unknown_outflows_cents)]));}
function renderReview(){
  if(D.review_inbox){const inbox=D.review_inbox;$("review-filter").closest(".controls").hidden=true;$("review-edit-link").hidden=true;
    const card=$("review-table").closest("article");card.querySelector("h2").textContent="Review";card.querySelector(".note").hidden=true;
    if(!document.querySelector("#review-evidence")){const evidence=document.createElement("article");evidence.id="review-evidence";evidence.className="card full review-coverage";evidence.innerHTML=`<details><summary>Classification evidence</summary><div class="table-wrap">${tableHTML(["Type","Movement","Count","Signed total","Dates","Reason"],R.review_groups.map(r=>[r.kind,r.merchant,r.count,money(r.signed_amount_cents),`${r.first_date} – ${r.last_date}`,r.reason]))}</div></details>`;card.after(evidence);}
    const items=[["categories","Needs a category","/finance/transactions?filter=review"],["matches","Check transaction matches","/finance/transactions?section=matches"],["claims","Check reimbursement links","/finance/transactions?section=reimbursements"],["connections","Check account sync","/finance?tab=connections"]];
    $("review-table").innerHTML=items.filter(([key])=>inbox[key]>0).map(([key,label,href])=>`<a class="inbox-item" href="${href}" target="_top"><span>${esc(label)}</span><span>${inbox[key]} <span aria-hidden="true">›</span></span></a>`).join("")||'<div class="empty">You’re caught up.</div>';
    $("limitations").closest("article").classList.add("review-coverage");return;}
  const v=$("review-filter").value;const rows=R.review_groups.filter(r=>v==="all"||(v==="unknown"?r.kind.startsWith("unknown_")||r.kind==="cash_withdrawal":v==="expense"?["expense","refund","fee","reward_credit"].includes(r.kind):["asset_funding","card_payment","debt_service"].includes(r.kind)));$("review-table").innerHTML=rows.length?tableHTMLRaw(["Type","Merchant / movement","Count","Signed total","Dates","Why review",""],rows.map(r=>[esc(r.kind),esc(r.merchant),esc(r.count),esc(money(r.signed_amount_cents)),esc(`${r.first_date} - ${r.last_date}`),esc(r.reason),editLink({id:(r.records||[])[0]})])):'<div class="empty">No groups in this filter.</div>';}
function renderTravel(){
  const budget=P.travel;
  set("travel-status",budget?"Starting allowance":"Unset");
  set("travel-decision",budget?`${money(budget.annual_cents)} allowance; ${money(budget.home_cents)} for home/holidays. Funded cash is ${budget.funded_cash_cents===null?"not recorded":money(budget.funded_cash_cents)}. See Goals & guardrails.`:"No annual travel allowance chosen. Seasonal spending is not a routine monthly baseline.");
  set("travel-period",budget?`${budget.start} to ${budget.end}. ${budget.status}. Allowance approval is not proof of affordability or funding.`:"No annual travel allowance approved.");
  set("travel-annual",budget?money0(budget.annual_cents):"Not chosen");
  set("travel-average",budget?`${money(budget.monthly_equivalent_cents)}/month equivalent, not a monthly spending cap or transfer instruction.`:"");
  set("travel-home",budget?money0(budget.home_cents):"Not chosen");
  set("travel-other",budget?money0(budget.other_cents):"Not chosen");
  set("travel-funded",budget&&budget.funded_cash_cents!==null?money0(budget.funded_cash_cents):"Not recorded");
  set("travel-funding",budget?`Planned funding source: ${budget.funding_source}. No cash transfer or stock sale is executed by this dashboard.`:"Funding source not chosen.");
}
const cashFields=[["cash","Cash held"],["bills","Non-travel bills"],["taxes","Additional tax holdback"],["reserve","Emergency reserve target"],["travel","Earmarked travel cash"],["bookings","Unpaid travel bookings"]];
function draftCashResult(values){
  if(values.some(value=>value===null))return null;
  if(values.some(value=>!Number.isSafeInteger(value)||value<0))throw new Error("Use nonnegative, safely representable amounts.");
  const holdback=Math.max(values[4],values[5]),protectedCash=values[1]+values[2]+values[3]+holdback;
  if(!Number.isSafeInteger(protectedCash))throw new Error("Combined reservations are too large to calculate safely.");
  return {headroom:values[0]-protectedCash,travelHoldback:holdback};
}
function renderCashDraft(){
  hideTooltip();const missing=[],values=[];
  for(const [id,label] of cashFields){
    const input=$("draft-"+id),raw=input.value;
    if(input.validity.badInput||(!input.validity.valid&&raw)){set("draft-cash-result",`Check ${label}: use a nonnegative dollar amount with at most two decimal places.`);return;}
    if(!raw){missing.push(label);values.push(null);continue;}
    const value=Math.round(Number(raw)*100);
    if(!Number.isSafeInteger(value)||value<0){set("draft-cash-result",`Check ${label}: amount is outside the supported range.`);return;}
    values.push(value);
  }
  if(missing.length){set("draft-cash-result","Not modeled. Still needed: "+missing.join(", ")+". Blank is not zero.");return;}
  if(!Number.isSafeInteger(values[1]+values[2]+values[3]+Math.max(values[4],values[5]))){set("draft-cash-result","Combined reservations are too large to calculate safely.");return;}
  const result=draftCashResult(values);
  set("draft-cash-result",`Temporary scenario: ${money(Math.abs(result.headroom))} ${result.headroom<0?"shortfall":"cash headroom"}; travel holdback ${money(result.travelHoldback)}. Estimates only, not saved or approved.`);
}
function resetCashDraft(){
  cashFields.forEach(([id,label])=>{const value=D.control_center.readiness.inputs[label];$("draft-"+id).value=value===null?"":(value/100).toFixed(2);});
  renderCashDraft();
}
function renderControlCenter(){
  const model=D.control_center,ready=model.readiness,budget=P.travel,travel=model.travel;
  set("cash-readiness-status",ready.missing.length?`${ready.missing.length} missing inputs`:"Dated estimate");
  set("cash-headroom",ready.headroom_cents===null?"Not yet established":money(Math.abs(ready.headroom_cents))+(ready.headroom_cents<0?" shortfall":""));
  set("cash-headroom-note",ready.missing.length?`Cash observed ${S.date}; still needed: ${ready.missing.join(", ")}. Stocks and scheduled vests are not included.`:`Based on cash observed ${S.date} and planning records ${model.planning_date||"without a recorded date"}. Refresh balances and confirm commitments before spending.`);
  $("cash-readiness-lines").innerHTML=[["Cash observed (before bills)",S.cash_before_bills_cents],["Non-travel bills",ready.inputs["Non-travel bills"]],["Additional tax holdback",ready.inputs["Additional tax holdback"]],["Emergency reserve target",ready.inputs["Emergency reserve target"]],["Travel holdback (cash or bookings)",ready.travel_holdback_cents]].map(([name,value])=>`<div class="cash-line"><span>${esc(name)}</span><strong class="${value===null?"warning":""}">${money(value)}</strong></div>`).join("");
  set("bill-watch-note",model.bills.length?`${money(model.listed_bill_total_cents)} in listed reference amounts, not verified unpaid or complete. Do not add card balances on top of statement bills or include travel twice.`:"No dated bill references saved. This does not mean there are no bills.");
  $("bill-watch-table").innerHTML=tableHTML(["Date","Bill reference","Observed amount","Status / basis"],model.bills.map(row=>[row.date,row.label,money(row.value_cents),`${row.status}. Observed ${row.observed}. ${row.note}`]));
  set("travel-control-annual",budget?money0(budget.annual_cents):"Not chosen");
  set("travel-control-period",budget?`${budget.start} to ${budget.end} · ${travel.period_status}`:"No dated allowance chosen");
  $("travel-control-lines").innerHTML=[["Cash actually earmarked",travel.funded_cash_cents],["Spent in allowance period",travel.spent_cents],["Unpaid booked commitments",travel.booked_cents],["Remaining allowance (not cash)",travel.remaining_allowance_cents],["Travel cash after booked commitments",travel.uncommitted_cash_cents]].map(([name,value])=>`<div class="cash-line"><span>${esc(name)}</span><strong class="${value===null?"warning":value<0?"bad":""}">${money(value)}</strong></div>`).join("");
  const chart=$("travel-control-bar");chart.replaceChildren();chart.classList.add("unknown");chart.setAttribute("aria-label","Travel allowance usage is unknown, not zero.");
  if(budget&&budget.annual_cents>0&&travel.remaining_allowance_cents!==null){
    chart.classList.remove("unknown");
    const total=Math.max(budget.annual_cents,travel.spent_cents+travel.booked_cents),rows=[["Spent",travel.spent_cents,"#58a6ff"],["Unpaid bookings",travel.booked_cents,"#d29922"],["Uncommitted allowance (not cash)",Math.max(0,travel.remaining_allowance_cents),"#48576a"]];
    chart.innerHTML=rows.filter(row=>row[1]>0).map(([label,value,color])=>`<span ${tipAttrs(label,[["Amount",money(value)],["Annual allowance",money(budget.annual_cents)],["Basis","Budget usage, not funded cash"]])} style="width:${value/total*100}%;background:${color}"></span>`).join("");
    chart.setAttribute("aria-label",`Travel budget usage: ${money(travel.spent_cents)} spent, ${money(travel.booked_cents)} unpaid bookings, ${money(travel.remaining_allowance_cents)} remaining allowance.`);
  }
  set("travel-control-note",travel.remaining_allowance_cents===null?"Usage is not reconciled. The allowance is not proof of funding; unknown does not mean 0% spent.":travel.remaining_allowance_cents<0?`${money(-travel.remaining_allowance_cents)} over the allowance. Review commitments before booking more.`:"Remaining allowance is permission within the plan, not spendable cash. Funded cash and bookings must be reviewed separately.");
  const events=model.stock_events,preview=events.filter(row=>row.status==="planned").slice(0,4);
  set("stock-calendar-note",`View date ${model.view_date}. ${D.stock?"RSU source "+D.stock.as_of+". ":""}No gross stock value is counted as spendable cash.`);
  const eventAmount=row=>row.shares!==null?`${row.shares} gross shares`:row.kind==="espp_purchase"?`${money(row.value_cents)} contributed capital`:row.kind==="cash_received"?`${money(row.value_cents)} ${row.status==="confirmed"?"recorded receipt":"expected receipt (unverified)"}`:`${money(row.value_cents)} sale amount`;
  $("stock-calendar").innerHTML=preview.length?preview.map(row=>`<div class="event"><time datetime="${esc(row.date)}">${esc(row.date)}</time><div><div class="event-kind ${esc(row.kind)}">${esc(row.kind.replaceAll("_"," "))}</div><strong>${esc(row.label)}</strong><div class="note">${esc(eventAmount(row))}</div><div class="note warning">${esc(row.state)}</div></div></div>`).join(""):'<div class="empty">No pending stock events recorded. That is not a confirmed future cash forecast.</div>';
  $("stock-calendar-table").innerHTML=tableHTML(["Date","Event","Amount / basis","Status","Source note"],events.map(row=>[row.date,row.label,eventAmount(row),row.state,`Observed ${row.observed}. ${row.note}`]));
  $("data-freshness").innerHTML=[["Cash / wealth snapshot",S.date],["Transaction collection",R.as_of+" (partial months flagged)"],["Paystub",D.payroll?D.payroll.advice_date:"Not imported"],["RSU export",D.stock?D.stock.as_of:"Not imported"],["Control context",model.planning_date||"Not recorded"],["Dashboard built",D.generated_at]].map(([label,value])=>`<span>${esc(label)}: ${esc(value)}</span>`).join("");
}
function buffer(){const raw=$("essentials").value,amount=Number(raw);if(!raw||!Number.isFinite(amount)||amount<=0){set("buffer-three","Not modeled");set("buffer-six","Not modeled");set("gap-three","");set("gap-six","");return;}const c=Math.round(amount*100);if(c>Number.MAX_SAFE_INTEGER/6){set("buffer-three","Estimate too large");set("buffer-six","Estimate too large");set("gap-three","");set("gap-six","");return;}[3,6].forEach(n=>{const key=n===3?"three":"six",target=c*n;set("buffer-"+key,money(target));if(S.cash_before_bills_cents===null){set("gap-"+key,"Cash valuation incomplete");return;}const diff=S.cash_before_bills_cents-target;set("gap-"+key,`${money(Math.abs(diff))} ${diff>=0?"above":"below"} using cash before bills`);});}
const tabGroups={spending:["spending"],overview:["overview","portfolio"],planning:["planning","payroll"],"history-flows":["history-flows"],connections:["connections"],review:["review"]};
const jumpMap={overview:"net-worth",portfolio:"net-worth",planning:"plan",payroll:"plan",review:"review",connections:"connections","history-flows":"flows",flows:"flows",plan:"plan",more:"review",spending:"spending"};
function activePrimaryView(){return document.querySelector(".tab[aria-selected=true]")?.dataset.view||"spending";}
function activateTab(button,event){hideTooltip();const ids=tabGroups[button.dataset.view]||[button.dataset.view];document.querySelectorAll(".tab").forEach(b=>b.setAttribute("aria-selected",String(b===button)));document.querySelectorAll(".view").forEach(v=>{v.classList.toggle("active",v.id===ids[0]);v.classList.toggle("secondary-active",ids.slice(1).includes(v.id));});ids.forEach(renderVisuals);history.replaceState(null,"","#"+button.id.slice(4));}
document.querySelectorAll(".tab").forEach(button=>button.addEventListener("click",event=>activateTab(button,event)));window.addEventListener("resize",()=>{(tabGroups[activePrimaryView()]||[activePrimaryView()]).forEach(renderVisuals);});
document.querySelectorAll("[data-jump]").forEach(button=>button.addEventListener("click",()=>{const tab=$("tab-"+(jumpMap[button.dataset.jump]||button.dataset.jump));if(tab){tab.click();tab.focus();tab.scrollIntoView({block:"nearest"});}}));
function renderAccounts(){
  const rows=[...S.assets.map(r=>({...r,sign:1})),...S.liabilities.map(r=>({...r,sign:-1}))],used=new Set();
  const groups=[["Cash",r=>r.bucket==="Bank / payment-app cash"],["Investments",r=>["Taxable investments","Crypto","ESPP contributions"].includes(r.bucket)],["Retirement & HSA",r=>["Retirement","HSA (restricted)"].includes(r.bucket)],["Credit cards",r=>r.kind==="Card balances"],["Loans",r=>r.sign<0],["Other",()=>true]].map(([name,test])=>{const list=rows.filter(r=>!used.has(r)&&test(r));list.forEach(r=>used.add(r));return [name,list.sort((a,b)=>(b.value_cents||0)-(a.value_cents||0))];}).filter(g=>g[1].length);
  const value=r=>r.value_cents===null?null:r.sign*r.value_cents;
  $("accounts-list").innerHTML=groups.map(([name,list])=>{const total=list.reduce((t,r)=>t+(value(r)||0),0);return `<details class="acct-group" open><summary><span>${esc(name)}</span><b class="${total<0?"neg":""}">${esc(money(total))}</b></summary><ul>${list.map(r=>{const tag=/^MANUAL/i.test(r.note||"")?"Manual":/STALE|fail/i.test(r.note||"")?"Stale":"";return `<li><span class="acct-name"><span>${esc(r.provider)}</span><small>${esc(r.account)}${tag?` · <em class="${tag==="Stale"?"warn":""}">${tag}</em>`:""}</small></span><b class="${(value(r)||0)<0?"neg":""}">${esc(money(value(r)))}</b></li>`;}).join("")}</ul></details>`;}).join("");
  if(D.hosted)$("accounts-actions").innerHTML='<a class="action" href="/finance/connections" target="_top">Add or manage accounts</a>';
}
function placeDashboardSections(){
  const planGrid=document.querySelector("#planning .grid"), flowGrid=document.querySelector("#history-flows .grid");
  [["cash-headroom",planGrid,"afterbegin"],["travel-control-annual",planGrid,"afterbegin"],["stock-calendar",planGrid,"afterbegin"],["rsu-upcoming-shares",planGrid,"beforeend"],["overview-pay-flow",planGrid,"beforeend"],["investment-flow-chart",flowGrid,"afterbegin"],["overview-bank-chart",flowGrid,"beforeend"]].forEach(([id,target,where])=>{const node=$(id)?.closest("article");if(node&&target&&node.parentElement!==target)target.insertAdjacentElement(where,node);});
  const cash=$("cash-headroom")?.closest("article");if(cash)planGrid.prepend(cash);
  const payroll=$("payroll");if(payroll)document.querySelector("#planning").after(payroll);
}
placeDashboardSections();
if(D.activity?.manuals?.length||D.activity?.claims?.length)$("activity-history-scope").hidden=false;
document.querySelectorAll("#overview details").forEach(details=>details.addEventListener("toggle",()=>{hideTooltip();if(details.open)renderVisuals("overview");}));
function relativeFreshness(){const chip=$("freshness-chip");chip.addEventListener("click",()=>{$("tab-connections").click();$("connections").scrollIntoView({block:"start"});},{once:true});let label=`Snapshot ${S.date}`;chip.className="fresh-chip";if(D.live?.enabled){const last=D.live.last_success?Date.parse(D.live.last_success):NaN;const minutes=Number.isFinite(last)?Math.round((Date.now()-last)/60000):null;const hasError=(D.live.warnings||[]).some(w=>/error|fail|stale/i.test(w));label=minutes===null?"Needs attention":minutes<60?`Synced ${minutes}m ago`:`Synced ${Math.round(minutes/60)}h ago`;if(hasError||minutes===null){chip.classList.add("error");label="Needs attention";}else if(minutes>120)chip.classList.add("stale");}chip.textContent=label;set("asof",label+(D.live?.enabled?" / production + manual":" / not live"));}
relativeFreshness();set("generated",`Generated ${D.generated_at}`);
set("nw",money(S.net_worth_cents));set("nw-note",`${money(S.assets_cents)} assets - ${money(S.liabilities_cents)} liabilities${S.unvalued_rows.length?"; "+S.unvalued_rows.length+" unvalued rows excluded":""}`);
set("cash",money(S.cash_before_bills_cents));set("liquid-cash",money(S.cash_before_bills_cents));set("retirement",money(S.retirement_cents));set("current-pay",money(P.monthly_cash_cents));
set("review-count",D.review_inbox?.total|| (D.review_inbox?"":R.review_groups.length));set("overview-review",D.review_inbox?`${D.review_inbox.total} items need attention.`:`${R.review_groups.length} review groups remain visible. No guessed reimbursements or hidden cash use.`);
const F=D.investment_flows;set("investment-periods",`Spending and actual RSU deliveries: ${F.spending_period}. Payroll channels: current-check monthly equivalents, not retroactive monthly contribution history.`);set("long-term-investing",money(F.long_term_monthly_cents));$("investment-legend").innerHTML=F.components.map(row=>`<span><i class="dot" style="background:${row.color}"></i>${esc(row.name)}</span>`).join("");set("investment-ytd-note",F.ytd_date?`Through paystub ${F.ytd_date}. Different period from the spending average. Employer HSA is included here, not estimated as a recurring monthly contribution. These channels are not all retained savings.`:"No verified payroll YTD data.");$("investment-ytd-table").innerHTML=tableHTML(["Contribution / delivery channel","Recorded YTD amount"],F.ytd_channels.map(row=>[row.name,money(row.value_cents)]));
if(D.stock)$("rsu-price").value=(D.stock.reference_price_cents/100).toFixed(2);$("rsu-price").addEventListener("input",renderRSUs);renderRSUs();
set("goal",money(P.goal_cents));set("goal-age",P.target_age===null?"No target age":`Near age ${P.target_age}`);const percent=P.goal_cents>0?S.net_worth_cents/P.goal_cents*100:null;$("goal-progress").style.width=percent===null?"0%":`${Math.max(0,Math.min(100,percent))}%`;set("goal-percent",percent===null?"Goal not recorded":`${percent.toFixed(1)}% of milestone`);set("goal-gap",P.goal_cents===null?"":`${money(Math.max(0,P.goal_cents-S.net_worth_cents))} gap`);
ring("asset-ring","asset-bars",[...S.buckets].sort((a,b)=>b.value_cents-a.value_cents),"Tracked assets / pre-debt");liquidity();payFlow();renderVisuals("overview");
if(D.history.length<2){$("history").innerHTML=`<div class="empty">One dated snapshot saved (${esc(S.date)}). No invented trend line. Future dated snapshots will extend this view.</div>`;}else{$("history").innerHTML=tableHTML(["Snapshot","Tracked net worth","Coverage"],D.history.map(r=>[r.date,money(r.net_worth_cents),r.scope_signature===D.history[0].scope_signature?"Same recorded account scope":"Scope changed; not directly comparable"]));}
R.monthly.forEach(r=>{const o=document.createElement("option");o.value=r.month;o.textContent=r.month+(r.partial?" (partial)":"");$("period").append(o);});$("period").addEventListener("change",renderSpending);
$("spend-month").addEventListener("change",event=>{plannerState.month=event.target.value;plannerState.category=null;renderPlanner();});
$("spend-account").addEventListener("change",event=>{plannerState.account=event.target.value;plannerState.month=defaultPlannerMonth(plannerState.account);plannerState.category=null;plannerState.showAll=false;renderPlanner();});
$("planner-mode-spending").addEventListener("click",()=>{plannerState.mode="spending";$("planner-mode-spending").setAttribute("aria-pressed","true");$("planner-mode-average").setAttribute("aria-pressed","false");renderPlanner();});
$("planner-mode-average").addEventListener("click",()=>{plannerState.mode="average";$("planner-mode-spending").setAttribute("aria-pressed","false");$("planner-mode-average").setAttribute("aria-pressed","true");renderPlanner();});
$("spend-bars-table-toggle").addEventListener("click",()=>{const table=$("spend-bars-table"),hidden=!table.hidden;table.hidden=hidden;$("spend-bars-table-toggle").setAttribute("aria-expanded",String(!hidden));});
$("spend-drill-back").addEventListener("click",()=>{plannerState.showAll=false;renderPlanner();});
renderSpending();renderPlanner();
$("recurring-table").innerHTML=tableHTML(["Merchant","Category","Months","Whole-collection total"],R.recurring_candidates.map(r=>[r.merchant,r.category,r.months.length,money(r.amount_cents)]));
set("base",money(P.annual_base_cents));set("check-net",money(P.net_check_cents));
set("retirement-election-note",P.retirement_election_note||'The stub label "401K After Tax" does not establish non-Roth versus designated-Roth treatment; election confirmation is still needed.');
if(D.payroll){const q=D.payroll;set("frequency",`${q.pay_frequency}: ${q.checks_per_year} checks / year; early deposits do not add checks`);set("check-alloc",money(q.employee_payroll_allocations_current_cents));set("match",money(q.employer_401k_match.current_cents));set("pay-period",`${q.period_start} to ${q.period_end}; advice ${q.advice_date}. Current-period arithmetic, not annual savings.`);$("check-stack").innerHTML=q.check_segments.map((r,i)=>`<span style="width:${r.value_cents/q.gross_earnings.current_cents*100}%;background:${colors[i%colors.length]}" title="${esc(r.name)}: ${esc(money(r.value_cents))}"></span>`).join("");$("check-table").innerHTML=tableHTML(["Channel","This paycheck"],q.check_segments.map(r=>[r.name,money(r.value_cents)]));set("pretax-ytd",`${money(q.pretax_401k.ytd_cents)} pre-tax YTD`);set("cap-note",P.deferral_limit_cents===null?"Shared elective-deferral limit not recorded.":`${money(P.deferral_limit_cents)} shared basic pre-tax/designated-Roth limit. At most ${money(Math.max(0,P.deferral_limit_cents-q.pretax_401k.ytd_cents))} remains before other elective deferrals.`);$("cap-progress").style.width=P.deferral_limit_cents>0?`${Math.min(100,q.pretax_401k.ytd_cents/P.deferral_limit_cents*100)}%`:"0%";}else{set("frequency","Paystub not verified");set("check-alloc","Not verified");set("match","Not verified");set("pay-period","No verified payroll extraction saved.");set("pretax-ytd","Not verified");set("cap-note","No contribution-cap readiness inference.");}
$("funding-table").innerHTML=tableHTML(["Collected month","Asset funding","Unknown receipts"],R.monthly.map(r=>[r.month+(r.partial?" (partial)":""),money(r.asset_funding_cents),money(r.unknown_inflows_cents)]));
if(D.payroll){document.querySelectorAll("#check-stack > span").forEach((span,i)=>{const r=D.payroll.check_segments[i];span.dataset.tip=JSON.stringify(tipPayload(r.name,[["This paycheck",money(r.value_cents)],["Share of gross",(r.value_cents/D.payroll.gross_earnings.current_cents*100).toFixed(2)+"%"]]));span.tabIndex=0;});}
$("bank-table").innerHTML=tableHTML(["Month","Inflows","Outflows","Actual net change"],R.monthly.map(r=>[r.month+(r.partial?" (partial)":""),money(r.bank_inflows_cents),money(r.bank_outflows_cents),money(r.bank_net_change_cents)]));
set("assets",money(S.assets_cents));set("debt",money(S.liabilities_cents));set("cards",money(S.card_balances_cents));set("loans",money(S.student_loans_cents));
$("holdings-table").innerHTML=tableHTML(["Account","Holding","Value","Quantity"],S.holdings.map(r=>[r.account,r.symbol,money(r.value_cents),r.quantity]));set("concentration-label",S.concentration_names.length?`${S.concentration_names.join(" / ")} direct-stock concentration`:"Direct-stock concentration not classified");set("concentration",S.concentration_percent===null?"Not available":`${S.concentration_percent.toFixed(1)}%`);
const holdings=new Map();S.holdings.forEach(r=>holdings.set(r.symbol,(holdings.get(r.symbol)||0)+r.value_cents));ring("holdings-ring","holdings-key",[...holdings].sort((a,b)=>b[1]-a[1]).map(([name,value])=>({name,value_cents:value})),"Taxable brokerage assets");fundingMix();
$("asset-table").innerHTML=tableHTML(["Provider","Account","Value","Classification / caveat"],S.assets.map(r=>[r.provider,r.account,money(r.value_cents),r.note]));$("liability-table").innerHTML=tableHTML(["Provider","Account","Balance","Notes"],S.liabilities.map(r=>[r.provider,r.account,money(r.value_cents),r.note]));renderAccounts();
$("planning-table").innerHTML=tableHTML(["Input","Value","Status"],P.planning_inputs.map(r=>[r.input,r.Value,r.Status]));set("projection-needs",P.projection_inputs_needed);set("behavior",P.confirmed_behavior);$("essentials").addEventListener("input",buffer);
renderTravel();
renderControlCenter();resetCashDraft();cashFields.forEach(([id])=>$("draft-"+id).addEventListener("input",renderCashDraft));$("cash-scenario-reset").addEventListener("click",resetCashDraft);
if(P.horizon_years>=1&&P.horizon_years<=D.scenario_model.max_years)$("scenario-years").value=String(P.horizon_years);set("scenario-assumptions",D.scenario_model.enabled?`Approximate investment-account base: ${money(D.scenario_model.investment_base_cents)}\n`+D.scenario_model.assumptions.map(s=>"- "+s).join("\n"):D.scenario_model.reason);$("scenario-monthly").addEventListener("input",renderScenarios);$("scenario-years").addEventListener("input",renderScenarios);$("scenario-zero").addEventListener("click",()=>{$("scenario-monthly").value="0";renderScenarios();});renderScenarios();
$("review-filter").addEventListener("change",renderReview);renderReview();set("review-edit-link","");$("review-edit-link").innerHTML=reviewEditLink();$("spend-category-edit").innerHTML=reviewEditLink();if(D.hosted){document.documentElement.classList.add("hosted");$("tab-transactions").hidden=false;}$("connection-add").innerHTML=D.hosted?'<a class="action primary" href="/finance/connections" target="_top" rel="noopener">+ Add connection</a>':"";set("limitations",R.limitations.map(s=>"- "+s).join("\n"));set("record-counts",`${R.source_row_count} source rows; ${R.mirrored_record_count} linked mirror records; ${R.excluded_activity_count} excluded non-monetary/non-posted rows. Those are not counts of unique purchases.`);
$("flow-period").addEventListener("change",renderHistoricalFlows);renderHistoricalFlows();
$("sources").innerHTML=D.sources.map(r=>`<a href="${esc(r.path)}">${esc(r.name)}</a>`).join("");
function plaidMoney(value,currency){return value===null?"Unknown":`${Number(value).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} ${currency}`;}
function renderConnections(){
  const items=D.plaid||[];
  const disclosure=(summary,body)=>`<details class="plaid-disclosure"><summary data-show="${esc(summary)}" data-hide="${esc(summary.replace(/^Show /,"Hide "))}">${esc(summary)}</summary><div class="disclosure-body">${body}</div></details>`;
  $("plaid-connections").innerHTML=items.length?items.map(item=>{
    const stale=!item.last_success||Date.now()-Date.parse(item.last_success)>86400000;
    const label=item.environment==="sandbox"?"SANDBOX / SYNTHETIC DATA":"PRODUCTION / REAL ACCOUNTS";
    const status=item.error?`Sync failed: ${item.error}. Previous data retained.`:stale?"Stale or not yet synced.":"Last sync succeeded; source data may lag.";
    const bankRows=item.products.includes("transactions")?`<h3>Bank / card activity</h3><p class="note">Initial history status: ${esc(item.transaction_status)}. Showing newest ${item.transactions.length} of ${item.transaction_count} cached records. Positive amounts are outflows; negative amounts are inflows/refunds. Transfers and card payments are not classified as spending here; pending entries are provisional.</p>${tableHTML(["Date","Account","Description","Amount","Status"],item.transactions.map(t=>[t.date,t.account,t.name,plaidMoney(t.amount,t.currency),t.pending?"Pending":"Posted"]))}`:"";
    const investmentSummary=item.products.includes("investments")?`<h3>Investment holdings</h3><p class="note">Only accounts and fields returned by the institution. This does not establish full ESPP, RSU, vesting, or retirement-plan coverage.</p>${tableHTML(["Account","Security","Quantity","Value","Price time"],item.holdings.map(h=>[h.account,h.name,h.quantity===null?"Unknown":String(h.quantity),plaidMoney(h.value,h.currency),h.price_as_of||"Not supplied"]))}`:"";
    const investmentRows=item.products.includes("investments")?`<h3>Investment activity</h3><p class="note">Rolling 90-day window from ${esc(item.investment_start||"not fetched")}; showing ${item.investments.length} of ${item.investment_count} records. Positive amounts are investment outflows/purchases; negative amounts are inflows/sales, not automatically income or spending.</p>${tableHTML(["Date","Account","Description","Type","Amount"],item.investments.map(t=>[t.date,t.account,t.name,t.type,plaidMoney(t.amount,t.currency)]))}`:"";
    return `<article class="card full"><div class="row"><h2>${esc(item.institution)}</h2><span class="pill ${item.environment==="sandbox"?"warning":""}">${label}</span></div>
      <p class="note ${item.error||stale?"warning":""}">${esc(status)}</p>
      <p class="note">Last successful fetch: ${esc(item.last_success||"Never")} / Last attempt: ${esc(item.last_attempt||"Never")}. A fetch timestamp is not the institution's valuation time.</p>
      ${tableHTML(["Account","Type","Current balance","Available","Source balance time"],item.accounts.map(a=>[a.name,a.subtype||a.type,plaidMoney(a.current,a.currency),plaidMoney(a.available,a.currency),a.balance_as_of||"Not supplied"]))}
      ${bankRows?disclosure(`Show transactions (${item.transactions.length})`,bankRows):""}
      ${investmentSummary}
      ${investmentRows?disclosure(`Show investment activity (${item.investments.length})`,investmentRows):""}
      </article>`;
  }).join(""):'<div class="card full"><h2>No Plaid connections yet</h2><p class="note">Start with <code>python3 finance/plaid_sync.py configure</code>, then <code>python3 finance/plaid_sync.py connect</code>. Credentials are entered privately in your terminal and stored in macOS Keychain. See finance/README.md for setup.</p></div>';
  document.querySelectorAll(".plaid-disclosure").forEach(details=>details.addEventListener("toggle",()=>{const s=details.querySelector("summary");s.textContent=details.open?s.dataset.hide:s.dataset.show;}));
}

renderConnections();
$("plaid-reload").addEventListener("click",()=>{location.hash="connections";location.reload();});
const live=D.live||{enabled:false};
if(live.enabled){
  $("plaid-auto").parentElement.hidden=true;
  set("asof",`Production + manual / built ${D.generated_at}`);
  const bannerBody=$("data-banner").querySelector("div"), refreshControl=$("live-refresh");
  bannerBody.textContent=`Mapped Production balances now drive wealth, assets/debt and goal progress. ${live.manual_count} accounts still use manual observations from ${live.historical_date}; totals are mixed-date estimates, not guaranteed real-time. Cash headroom stays unknown when current cash coverage is incomplete. Spending extends reviewed exports with non-overlapping Plaid activity; new months are partial. Plans, payroll and stock awards remain dated.`;
  if(!live.last_success||Date.now()-Date.parse(live.last_success)>86400000)bannerBody.prepend("STALE SYNC: at least one connection has not refreshed in 24 hours. ");
  $("live-coverage-table").innerHTML=tableHTML(["Provider","Account","Source","Fetch / observation","Caveat"],live.coverage.map(r=>[r.provider,r.account,r.basis,r.fetched,r.note]));
  set("live-warnings",live.warnings.join("\n\n"));
  if(live.boundary.length)$("live-warnings").insertAdjacentHTML("afterend",`<h3>Excluded cutoff / valuation exceptions</h3>${tableHTML(["Provider","Account","Date","Description","Reason"],live.boundary.map(r=>[r.provider,r.account,r.date,r.description,r.reason]))}`);
  bannerBody.append(" Live extension: only mapped bank/card activity after each export cutoff. New months remain partial; payment apps and other missing sources are not zero. Pending transactions and cutoff exceptions are excluded. Provider classifications are provisional. See Connected accounts for coverage.");
  bannerBody.append(refreshControl);refreshControl.hidden=false;
  if(R.monthly.length){$("period").value=defaultPlannerMonth()||R.monthly[R.monthly.length-1].month;renderSpending();renderPlanner();}
  set("nw-note",`${money(S.assets_cents)} known assets - ${money(S.liabilities_cents)} known liabilities. Mixed-date provisional total; ${S.unvalued_rows.length} unknown balances excluded.`);
  if(S.unvalued_rows.length){$("goal-progress").style.width="0%";set("goal-percent","Incomplete balance coverage");set("goal-gap","Progress not calculated");}
  set("cash-headroom-note","Current cash coverage is not necessarily complete. Manual cash observations, unreported brokerage cash and reservations need reconciliation before spending.");
  $("data-freshness").textContent=`Production + manual balances; oldest successful connection fetch: ${live.last_success||"Never"}. Historical snapshot: ${live.historical_date}. Dashboard built: ${D.generated_at}. See Connected accounts for per-account freshness.`;
}else{
  $("live-coverage").hidden=true;
}
const PHONE_KEEP=["#accounts-card","#spend-summary","#spend-category-card","#upcoming","#overview .metric","#nw-trend-card","#asset-table","#liability-table","#cash-headroom","#travel-control-annual","#payroll .metric","#budget-card","#review .card","#connections .card"];
document.querySelectorAll(PHONE_KEEP.join(",")).forEach(el=>{const card=el.closest(".card");if(card)card.dataset.m="";});
const PHONE_TITLES={"RSU vesting schedule — not just bank deposits":"RSU vesting","Contribution caps change the cash picture":"Contribution caps","What funded checking?":"Checking inflows","Stock events, not cash promises":"Stock events","Cash-buffer scratchpad":"Emergency buffer","Explore the scale of the goal":"Goal projection","Travel: allowance vs funded cash":"Travel","One paycheck, reconciled":"Paycheck breakdown","Taxable holdings at a glance":"Holdings","Where the assets sit":"Asset mix","Every category, not just the largest slices":"All categories","Recurring / frequent obligation candidates":"Recurring charges","Uncertainty is part of the data":"Needs review","Coverage / calculation boundaries":"Coverage","How one paycheck is routed":"Where each paycheck goes","Seasonal travel fund":"Travel fund","RSUs still on the calendar":"Upcoming RSUs","Wealth milestone":"Goal","Try a temporary cash-headroom scenario":"Try a scenario","Upcoming bill references — not a complete bill budget":"Upcoming bills","Actual vesting and withholding by collected month":"Vesting history","Wealth distribution and accessibility":"Asset breakdown","The cash-account picture, month by month":"Cash by month","Recorded year-to-date channels, including employer money":"Year-to-date","Read the model assumptions":"Assumptions","Current annualized base rate":"Base salary","Employee allocations / check":"Deductions / check","Employer 401(k) match / check":"401(k) match / check"};
if(matchMedia("(max-width:650px)").matches)document.querySelectorAll(".view .card h2,.view details>summary,.view .card.metric>.label").forEach(h=>{const t=PHONE_TITLES[h.textContent.trim()];if(t)h.textContent=t;});
// Phones: secondary cards collapse to a one-tap title row (details cards already collapse natively).
document.querySelectorAll(".view article.card:not([data-m])").forEach(card=>{const title=card.querySelector("h2,.label")?.textContent.trim();if(!title)return;
  const head=document.createElement("button");head.type="button";head.className="m-fold-head";head.textContent=title;head.setAttribute("aria-expanded","false");
  head.addEventListener("click",()=>{const open=card.classList.toggle("m-open");head.setAttribute("aria-expanded",String(open));if(open)(tabGroups[activePrimaryView()]||[activePrimaryView()]).forEach(renderVisuals);});
  card.classList.add("m-fold");card.prepend(head);});
if(D.hosted)$("tab-settings").hidden=false;
function syncHideButton(){$("m-hide").setAttribute("aria-checked",String(HIDE));$("m-hide").title=HIDE?"Show values":"Hide values";}
// Also called by the portal's top-bar switch, so neither needs to reload the dashboard.
window.atlasSetHide=on=>{if(on===HIDE)return;HIDE=on;hideTooltip();setMasking(on);syncHideButton();(tabGroups[activePrimaryView()]||[activePrimaryView()]).forEach(renderVisuals);};
syncHideButton();
$("m-hide").addEventListener("click",()=>{const on=!HIDE;document.cookie=`atlas_hide_values=${on?1:0}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol==="https:"?"; Secure":""}`;window.atlasSetHide(on);});
try{if(top.matchMedia("(display-mode: standalone)").matches||top.navigator.standalone)document.body.classList.add("standalone");}catch(error){}
const hashTarget=location.hash.slice(1);
const requestedTab=document.getElementById("tab-"+(jumpMap[hashTarget]||hashTarget));
if(requestedTab&&requestedTab.classList.contains("tab"))requestedTab.click();
// Reloads (hide-values switch, auto refresh) return to the same tab and scroll position.
try{const saved=JSON.parse(sessionStorage.getItem("atlas-scroll")||"null");sessionStorage.removeItem("atlas-scroll");
  if(saved&&saved.hash===location.hash)addEventListener("load",()=>setTimeout(()=>scrollTo(0,saved.y),50),{once:true});}catch(error){}
window.addEventListener("pagehide",()=>{try{sessionStorage.setItem("atlas-scroll",JSON.stringify({hash:location.hash,y:scrollY}));}catch(error){}});
let refreshTicks=0;
setInterval(()=>{
  refreshTicks++;
  const editing=["INPUT","SELECT","TEXTAREA"].includes(document.activeElement.tagName);
  const selected=document.querySelector(".view.active").id;
  const shouldReload=live.enabled?$("dashboard-auto").checked&&refreshTicks%5===0:
    (D.plaid||[]).length&&selected==="connections"&&$("plaid-auto").checked;
  if(shouldReload&&!editing){location.hash=selected;location.reload();}
},60000);
</script></body></html>"""



def render(data: dict) -> str:
    encoded = json.dumps(data, ensure_ascii=True, separators=(",", ":"))
    encoded = encoded.replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026")
    return HTML.replace("__CATEGORY_GROUPS__", json.dumps(SPENDING_GROUPS)).replace("__FINANCE_DATA__", encoded)
