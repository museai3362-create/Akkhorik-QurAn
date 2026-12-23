#!/usr/bin/env python3
"""Deploy this folder to the existing Vercel project akkhorik-quran.
Uploads every file by SHA1 (upload_file), then creates a production
deployment referencing the uploaded files. Needed because the Bengali
audio MP3s make a single inline deployment request too large."""
import base64, concurrent.futures, hashlib, json, pathlib, subprocess, sys, time

ROOT = pathlib.Path(__file__).parent
TEAM_ID = "team_3m9IOmq45b0nqp53vWP2Hvgr"
PROJECT_ID = "prj_mnH1LQCs7KhnR4RrB4srWxsemrVs"
EXCLUDE_DIRS = {".raw", ".raw-v2", ".git", "node_modules"}

def call_tool(name, args, timeout=180):
    r = subprocess.run(["/opt/hatch/bin/vercel", "call-tool", "--name", name,
                        "--arguments-json", json.dumps(args)],
                       capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(f"{name} failed: {(r.stderr or r.stdout)[:600]}")
    out = json.loads(r.stdout)
    text = out["content"][0]["text"]
    return json.loads(text).get("result", {})

def deploy_files():
    files = []
    for p in sorted(ROOT.rglob("*")):
        if p.is_dir() or any(part in EXCLUDE_DIRS for part in p.relative_to(ROOT).parts):
            continue
        if p.name == "deploy-vercel.py":
            continue
        files.append(p)
    return files

def upload(p):
    data = p.read_bytes()
    sha = hashlib.sha1(data).hexdigest()
    args = {"teamId": TEAM_ID, "xVercelDigest": sha, "contentLength": len(data),
            "requestBody": base64.b64encode(data).decode()}
    last = None
    for attempt in range(6):
        try:
            call_tool("upload_file", args)
            return {"file": str(p.relative_to(ROOT)), "sha": sha, "size": len(data)}
        except Exception as e:  # noqa: BLE001
            last = e; time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"upload {p.name}: {last}")

def main():
    files = deploy_files()
    big = [f"{p.relative_to(ROOT)} ({p.stat().st_size} B)" for p in files if p.stat().st_size > 90000]
    if big:
        raise SystemExit("files too large for connector argument limit, split them: " + ", ".join(big))
    total = sum(p.stat().st_size for p in files)
    print(f"uploading {len(files)} files, {total/1048576:.2f} MB", flush=True)
    refs = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        for i, ref in enumerate(ex.map(upload, files), 1):
            refs.append(ref)
            if i % 50 == 0 or i == len(files):
                print(f"uploaded {i}/{len(files)}", flush=True)
    result = call_tool("create_deployment", {
        "teamId": TEAM_ID,
        "requestBody": {"name": "akkhorik-quran", "project": PROJECT_ID,
                        "target": "production", "files": refs},
    }, timeout=300)
    print("deployment:", json.dumps(result)[:1200], flush=True)
    dep = result.get("deployment") or result
    dep_id = dep.get("id") or dep.get("uid")
    if not dep_id:
        print("no deployment id returned"); return
    for _ in range(60):
        time.sleep(5)
        d = call_tool("get_deployment", {"teamId": TEAM_ID, "idOrUrl": dep_id})
        d = d.get("deployment") or d
        state = d.get("readyState") or d.get("status") or d.get("state")
        print("state:", state, "url:", d.get("url"), flush=True)
        if state in ("READY", "ERROR", "CANCELED"):
            print(json.dumps({k: d.get(k) for k in ("id", "url", "readyState", "target")}))
            if state != "READY":
                sys.exit(2)
            return
    print("timed out waiting for deployment"); sys.exit(3)

if __name__ == "__main__":
    main()
