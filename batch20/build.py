#!/usr/bin/env python3
import json, os
os.chdir(os.path.dirname(os.path.abspath(__file__)) + "/..")
VER = "3.22.0"
data = {}
for p in ("part21a","part21b","part20a","part20b"):
    data.update(json.load(open(f"batch20/{p}.json", encoding="utf-8")))
assert len(data) == 247, len(data)
for s,n in ((21,112),(20,135)):
    for i in range(1,n+1):
        k=f"{s}:{i}"; assert k in data,k
        for f in ("literal","en","pron","words"): assert data[k].get(f),(k,f)
json.dump(data, open("batch20/all.json","w",encoding="utf-8"), ensure_ascii=False, indent=1)
keys = sorted(data, key=lambda k: tuple(map(int,k.split(":"))))
def js(o): return json.dumps(o, ensure_ascii=False)
lines=[f"// v{VER} batch: surahs 21-20 handcrafted literal layer (translation only;",
       "// Bengali audio for these ayahs will be added later).",
       "Object.assign(window.LITERAL, {"]
for k in keys:
    e=data[k]
    entry={"literal":e["literal"],"pron":e["pron"],"words":e["words"]}
    if e.get("note"): entry["note"]=e["note"]
    lines.append(f'{js(k)}:{js(entry)},')
lines.append("});"); lines.append("Object.assign(window.LITERAL_EN, {")
for k in keys: lines.append(f'{js(k)}:{js(data[k]["en"])},')
lines.append("});")
lines.append("window.LITERAL_COMPLETE="+js([1]+list(range(20,115)))+";")
lines.append("(function(){"); lines.append("  window.SHAN = window.SHAN || {};")
nulls=[k for k in keys if not data[k].get("shan")]
if nulls: lines.append(f'  {js(" ".join(nulls))}.split(" ").forEach(function (k) {{ window.SHAN[k] = null; }});')
for k in keys:
    s=data[k].get("shan")
    if isinstance(s,str):
        # normalize "text (source)" -> {text, source}
        import re
        m=re.match(r"^(.*)\s*\(([^()]*)\)\s*$", s, re.S)
        s={"text":m.group(1).strip(),"source":m.group(2).strip()} if m else {"text":s,"source":""}
    if s:
        lines.append(f'  var shan = {js(s)};')
        lines.append(f'  {js(k)}.split(" ").forEach(function (k) {{ window.SHAN[k] = shan; }});')
lines.append("})();")
open("literal-20-21.js","w",encoding="utf-8").write("\n".join(lines)+"\n")
diffs={k:data[k]["diff"] for k in keys if data[k].get("diff")}
dl=[f"// v{VER} — difference marker data for surahs 21-20 (see difference.js).","Object.assign(window.DIFF, {"]
for k,v in diffs.items(): dl.append(f"{js(k)}:{js(v)},")
dl.append("});")
open("difference-28.js","w",encoding="utf-8").write("\n".join(dl)+"\n")
print("ayahs",len(data),"diff flagged",len(diffs))
