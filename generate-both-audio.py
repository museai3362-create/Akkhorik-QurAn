"""Generate pre-encoded Arabic+Bangla merged MP3 per literal ayah into audio/both-v1/.
Arabic (44.1kHz) and Bengali TTS (24kHz) cannot be byte-concatenated; ffmpeg
re-encodes to uniform 32kHz mono 64kbps. Files >85KB must then be split into
SSSAAA-1.mp3, -2.mp3... chunks + parts.json (deploy file-size limit); share.js
rejoins them. Run after every new literal batch (new ayahs only; existing skipped).
"""
import os, re, subprocess, urllib.request, concurrent.futures, json
root=os.path.expanduser("~/workspace/akkhorik-quran")
bn_dir=os.path.join(root,"audio/bn-v2"); out_dir=os.path.join(root,"audio/both-v1")
os.makedirs(out_dir,exist_ok=True); os.makedirs("/tmp/ar-cache",exist_ok=True)
ayahs={}
for f in os.listdir(bn_dir):
    m=re.match(r"(\d{3})(\d{3})(?:-(\d+))?\.mp3$",f)
    if m: ayahs.setdefault((int(m.group(1)),int(m.group(2))),[]).append((int(m.group(3) or 1),f))
for k in ayahs: ayahs[k]=[f for _,f in sorted(ayahs[k])]
print("ayahs",len(ayahs))
def job(item):
    (s,a),parts=item
    out=os.path.join(out_dir,f"{s:03d}{a:03d}.mp3")
    if os.path.exists(out) and os.path.getsize(out)>1000: return (s,a,"skip")
    ar=f"/tmp/ar-cache/{s:03d}{a:03d}.mp3"
    if not os.path.exists(ar):
        url=f"https://verses.quran.foundation/Alafasy/mp3/{s:03d}{a:03d}.mp3"
        try: data=urllib.request.urlopen(url,timeout=30).read()
        except Exception:
            # fallback needs global number; compute from surahs.json
            sur=json.load(open(os.path.join(root,"surahs.json")))
            lst=sur if isinstance(sur,list) else sur.get("surahs",[])
            g=a+sum(x["ayahs"] for x in lst if x["n"]<s)
            data=urllib.request.urlopen(f"https://cdn.islamic.network/quran/audio/128/ar.alafasy/{g}.mp3",timeout=30).read()
        open(ar,"wb").write(data)
    inputs=[ar]+[os.path.join(bn_dir,p) for p in parts]
    cmd=["ffmpeg","-v","error","-y"]
    for i in inputs: cmd+=["-i",i]
    fc="".join(f"[{i}:a]" for i in range(len(inputs)))+f"concat=n={len(inputs)}:v=0:a=1,aresample=32000[out]"
    cmd+=["-filter_complex",fc,"-map","[out]","-ac","1","-b:a","64k","-map_metadata","-1",out]
    r=subprocess.run(cmd,capture_output=True,text=True)
    return (s,a,"ok" if r.returncode==0 else "FAIL "+r.stderr[:200])
with concurrent.futures.ThreadPoolExecutor(8) as ex:
    res=list(ex.map(job,sorted(ayahs.items())))
fails=[r for r in res if r[2] not in("ok","skip")]
print("done",len(res),"fails",fails[:10])
