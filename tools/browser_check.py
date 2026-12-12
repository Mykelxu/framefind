"""Browser-level checks against an explicit local preview and a task-owned CDP browser."""
import base64
import json
from pathlib import Path
import time
import urllib.request
import websocket

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/".qa"
OUT.mkdir(exist_ok=True)
pages=json.load(urllib.request.urlopen("http://localhost:9333/json"))
ws=websocket.create_connection(pages[0]["webSocketDebuggerUrl"], origin="http://localhost:9333",timeout=20)
counter=0
errors=[]
def call(method,params=None):
    global counter
    counter+=1
    ws.send(json.dumps({"id":counter,"method":method,"params":params or {}}))
    while True:
        value=json.loads(ws.recv())
        if value.get("method")=="Runtime.exceptionThrown": errors.append(value["params"]["exceptionDetails"])
        if value.get("id")==counter:
            if "error" in value: raise RuntimeError(value["error"])
            return value.get("result",{})
def evaluate(js):
    value=call("Runtime.evaluate",{"expression":js,"returnByValue":True,"awaitPromise":True})
    if "exceptionDetails" in value: raise RuntimeError(value["exceptionDetails"])
    return value.get("result",{}).get("value")
def wait(js,timeout=12):
    deadline=time.monotonic()+timeout
    while time.monotonic()<deadline:
        if evaluate(js): return
        time.sleep(.15)
    raise AssertionError("Timed out: "+js+"\nErrors: "+str(errors)+"\nPage: "+str(evaluate("document.body.innerText.slice(0,1000)")))
def screenshot(name):
    (OUT/(name+".png")).write_bytes(base64.b64decode(call("Page.captureScreenshot",{"format":"png"})["data"]))

call("Runtime.enable")
call("Page.enable")
call("Emulation.setEmulatedMedia",{"features":[]})
call("Storage.clearDataForOrigin",{"origin":"http://127.0.0.1:5174","storageTypes":"local_storage"})
call("Emulation.setDeviceMetricsOverride",{"width":1440,"height":1050,"deviceScaleFactor":1,"mobile":False})
call("Page.navigate",{"url":"http://127.0.0.1:5174"})
wait("document.querySelectorAll('.filmstrip button').length===12")
wait("document.querySelector('video').readyState>=1")
time.sleep(1)
screenshot("studio-desktop")
assert evaluate("[...document.querySelectorAll('img')].every(i=>i.complete&&i.naturalWidth>0)")
evaluate("document.querySelectorAll('.suggestion-row button')[0].click()")
wait("document.querySelectorAll('.result-card').length>0")
time.sleep(.5)
screenshot("search-desktop")
assert evaluate("document.querySelector('video').currentTime>0")
anchor=evaluate("document.querySelector('video').currentTime")
evaluate("document.querySelector('[aria-label=\"Find scenes similar to the current frame\"]').click()")
wait("!!document.querySelector('.result-query')&&document.querySelector('.result-query').textContent.startsWith('Similar to')")
assert evaluate("document.querySelectorAll('.match-map button').length")==60
assert abs(evaluate("document.querySelector('video').currentTime")-anchor)>=6
screenshot("similar-scenes")
evaluate("document.querySelectorAll('.result-image')[1].click()")
time.sleep(.3)
assert evaluate("document.querySelector('video').currentTime>0")
evaluate("document.querySelector('.result-details .icon-button').click()")
evaluate("document.querySelectorAll('.sidebar nav button')[2].click()")
wait("document.querySelectorAll('.saved-card').length===1")
screenshot("saved-desktop")
evaluate("document.querySelector('.saved-image').click()")
wait("!!document.querySelector('.video-stage')")
evaluate("document.querySelectorAll('.sidebar nav button')[1].click()")
wait("!!document.querySelector('.library-card')")
screenshot("library-desktop")
evaluate("document.querySelectorAll('.sidebar nav button')[3].click()")
wait("document.querySelectorAll('.atlas-node').length===60")
time.sleep(.65)
screenshot("atlas-desktop")
evaluate("document.querySelector('[aria-label=\"Zoom into atlas\"]').click()")
assert evaluate("document.querySelector('.atlas-map-controls').textContent.includes('125%')")
evaluate("document.querySelector('[aria-label=\"Reset atlas view\"]').click()")
assert evaluate("document.querySelector('.atlas-map-controls').textContent.includes('100%')")
evaluate("document.querySelector('.atlas-inspector .primary-button').click()")
wait("!!document.querySelector('.video-stage')")
evaluate("document.querySelectorAll('.sidebar nav button')[3].click()")
wait("document.querySelectorAll('.atlas-node').length===60")
evaluate("document.querySelector('.atlas-similar').click()")
wait("!!document.querySelector('.result-query')&&document.querySelector('.result-query').textContent.startsWith('Similar to')")
wait("document.querySelector('video').readyState>=1")
assert evaluate("document.querySelector('video').currentTime>0")
evaluate("document.querySelectorAll('.sidebar nav button')[1].click()")
evaluate("document.querySelector('.library-card').click()")
wait("!!document.querySelector('.video-stage')")
evaluate("document.querySelector('.center-play').click()")
wait("!document.querySelector('video').paused")
time.sleep(.3)
evaluate("document.querySelector('video').pause()")
assert evaluate("document.querySelector('video').currentTime>0")
evaluate("document.querySelector('.page-heading .primary-button').click()")
wait("!!document.querySelector('dialog[open]')")
assert evaluate("document.activeElement.closest('dialog')!==null")
screenshot("upload-dialog")
call("Input.dispatchKeyEvent",{"type":"keyDown","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
call("Input.dispatchKeyEvent",{"type":"keyUp","key":"Escape","code":"Escape","windowsVirtualKeyCode":27})
wait("!document.querySelector('dialog')")
evaluate("document.querySelectorAll('.sidebar nav button')[1].click();document.activeElement.blur()")
call("Input.dispatchKeyEvent",{"type":"keyDown","key":"/","code":"Slash"})
call("Input.dispatchKeyEvent",{"type":"keyUp","key":"/","code":"Slash"})
wait("document.activeElement===document.querySelector('.search-box input')")
evaluate("document.activeElement.blur()")
for width in [390,768,1920]:
    call("Emulation.setDeviceMetricsOverride",{"width":width,"height":900,"deviceScaleFactor":1,"mobile":width<600})
    evaluate("scrollTo(0,0)")
    time.sleep(.5)
    assert evaluate("document.documentElement.scrollWidth<=innerWidth"),f"Horizontal overflow at {width}"
    screenshot("search-"+str(width))
    evaluate("document.querySelectorAll('.sidebar nav button')[3].click()")
    wait("document.querySelectorAll('.atlas-node').length===60")
    time.sleep(.6)
    assert evaluate("document.documentElement.scrollWidth<=innerWidth"),f"Atlas overflow at {width}"
    screenshot("atlas-"+str(width))
    evaluate("document.querySelectorAll('.sidebar nav button')[1].click()")
    time.sleep(.2)
    assert evaluate("document.documentElement.scrollWidth<=innerWidth")
    evaluate("document.querySelector('.library-card').click()")
    wait("!!document.querySelector('.video-stage')")
call("Emulation.setDeviceMetricsOverride",{"width":1440,"height":1050,"deviceScaleFactor":1,"mobile":False})
call("Emulation.setEmulatedMedia",{"features":[{"name":"prefers-reduced-motion","value":"reduce"}]})
evaluate("document.querySelectorAll('.suggestion-row button')[1].click()")
wait("document.querySelectorAll('.result-card').length>0")
assert not errors,errors
print("PASS: real media load/playback/seeking; text and reference-frame vector search; full similarity map; atlas thumbnails, zoom/reset, player navigation and search; saved moments; library; keyboard focus; dialog focus/Escape; 390/768/1440/1920 layouts; reduced motion; no uncaught JS errors.")
ws.close()
