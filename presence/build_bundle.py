from pathlib import Path
import urllib.request

js = urllib.request.urlopen("https://xg5.wikigames.ir/assets/index-CN4LRAfU.js", timeout=120).read().decode("utf-8", "replace")
needle = '[{"id":"PPSA'
start = js.find(needle)
if start < 0:
    raise SystemExit("games array start not found")
depth = 0
in_str = False
esc = False
end = None
for j, c in enumerate(js[start:], start):
    if in_str:
        if esc:
            esc = False
        elif c == "\\":
            esc = True
        elif c == '"':
            in_str = False
        continue
    if c == '"':
        in_str = True
    elif c in "[{":
        depth += 1
    elif c in "]}":
        depth -= 1
        if depth == 0 and c == "]":
            end = j + 1
            break
if not end:
    raise SystemExit("games array end not found")
parse_start = js.rfind("JSON.parse(`", 0, start)
if parse_start < 0 or js[end:end + 2] != "`)":
    raise SystemExit("unexpected wrapper")
mapper = (
    'await(await fetch("https://whiteravix.github.io/XCat5/games.json")).json()'
    '.then(list=>list.map(g=>{const a=g.art||{},p=g.platform||"ps5",t=g.title||g.id||"",'
    's=(t.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||String(g.id||"").toLowerCase());'
    'return{id:g.id,slug:s,title:t,shortDescription:"",about:"",developer:g.developer||"",publisher:g.publisher||"",'
    'releaseDate:g.releaseDate||(g.year?String(g.year):""),genres:g.genres||[],features:g.features||[],'
    'metacritic:g.metacritic??null,recommendations:g.recommendations||0,ageRating:null,'
    'images:{cover:a.cover||"",hero:a.hero||"",logo:a.logo||"",header:a.hero||a.cover||""},'
    'screenshots:[],sizeGb:g.sizeGb??null,platforms:[p]};}).sort((a,b)=>String(a.title).localeCompare(String(b.title))))'
)
patched = js[:parse_start] + mapper + js[end + 2:]
out = Path("presence/index-CN4LRAfU.js")
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(patched)
print("wrote", out, "bytes", out.stat().st_size)
