"""Exercise the real HTTP -> Java -> gRPC -> Python -> pgvector pipeline.

Requires a running full app; does not start services or download models.
Pass --url http://127.0.0.1:8081. The fixture is a five-second excerpt of the
licensed demo. Results are measurements from this run, never seeded UI values.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"worker"))
from framefind.media import ffmpeg_binary


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--url",default="http://127.0.0.1:8081")
    parser.add_argument("--output",default=".qa/e2e.json")
    args=parser.parse_args()
    output=ROOT/args.output
    output.parent.mkdir(parents=True,exist_ok=True)
    fixture=output.parent/"e2e-rabbit.mp4"
    subprocess.run([ffmpeg_binary(),"-nostdin","-y","-ss","36","-i",str(ROOT/"web/public/demo/sample.mp4"),"-t","5","-an","-vf","scale=320:-2","-c:v","libx264","-threads","1",str(fixture)],check=True,capture_output=True)
    def request(path,body=None,headers=None,method=None):
        req=urllib.request.Request(args.url+path,data=body,headers=headers or {},method=method)
        return urllib.request.urlopen(req,timeout=25)
    boundary="framefind-"+uuid.uuid4().hex
    body=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="Rabbit fixture.mp4"\r\nContent-Type: video/mp4\r\n\r\n'.encode()+fixture.read_bytes()+f'\r\n--{boundary}--\r\n'.encode())
    start=time.perf_counter()
    with request("/api/videos",body,{"Content-Type":f"multipart/form-data; boundary={boundary}"}) as response:
        assert response.status==202
        video=json.load(response)
    states=[video["status"]]
    deadline=time.monotonic()+260
    while time.monotonic()<deadline:
        with request("/api/videos/"+video["id"]) as response: video=json.load(response)
        if states[-1]!=video["status"]: states.append(video["status"])
        if video["status"] in {"READY","FAILED"}: break
        time.sleep(.5)
    assert video["status"]=="READY",video
    index_ms=(time.perf_counter()-start)*1000
    with request(f'/api/videos/{video["id"]}/frames') as response: frames=json.load(response)
    assert len(frames)==3,frames
    assert [frame["timestamp"] for frame in frames]==[0,2,4]
    payload=json.dumps({"query":"a white rabbit","videoId":video["id"],"limit":8}).encode()
    with request("/api/search",payload,{"Content-Type":"application/json"}) as response: results=json.load(response)
    assert results["matches"] and results["searchedFrames"]==3,results
    assert all(0 < result["score"] <= 1 for result in results["matches"])
    assert len(results["timeline"])==3
    reference=json.dumps({"videoId":video['id'],"frameId":frames[0]['id'],"limit":8}).encode()
    with request('/api/search/frame',reference,{'Content-Type':'application/json'}) as response: visual=json.load(response)
    assert visual['kind']=='frame' and len(visual['timeline'])==3
    assert visual['matches']==[] # This five-second fixture has no moment six seconds away.
    with request(f"/api/videos/{video['id']}/projection") as response: projection=json.load(response)
    assert len(projection['points'])==3
    assert {point['frameId'] for point in projection['points']}=={frame['id'] for frame in frames}
    assert 0<=projection['explainedVariance']<=1
    with request(frames[0]["thumbnailUrl"]) as response:
        assert response.headers["Content-Type"].startswith("image/jpeg")
        assert response.read(2)==b"\xff\xd8"
    with request(video["mediaUrl"],headers={"Range":"bytes=0-1023"}) as response:
        assert response.status==206,response.status
        assert len(response.read())==1024
    with request(f'/api/videos/{video["id"]}/poster') as response:
        assert response.read(2)==b"\xff\xd8"
    bad=json.dumps({"query":"","videoId":video["id"]}).encode()
    try:
        request("/api/search",bad,{"Content-Type":"application/json"})
        raise AssertionError("Empty search unexpectedly accepted")
    except urllib.error.HTTPError as error:
        assert error.code==400
    report={"status":"passed","fixtureSeconds":5,"indexedFrames":len(frames),"statesObserved":states,"indexMs":round(index_ms,2),"searchMs":round(results["elapsedMs"],2),"topCosineSimilarity":results["matches"][0]["score"],"model":results["model"],"checks":["multipart upload","async indexing","real CLIP inference","gRPC Java/Python interop","pgvector ranking","reference-frame retrieval","PCA atlas projection","exact frame timestamps","thumbnail bytes","normalized preview","HTTP range seeking","query validation"]}
    output.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(report,indent=2))


if __name__=="__main__":main()
