# SVG -> pixel art: renders tools/svg/*.svg with headless Chromium, averages down to a 16x16 grid, snaps each dot
# to the palette (light / orange / transparent) and saves a 64x64 PNG (4px per dot) in icons/ui/.
# Run: python3 tools/svg-to-dots.py        (needs node + playwright, which this repo's tests already use)
import glob, os, subprocess, tempfile
from PIL import Image
LIGHT, ORANGE = (232, 237, 241), (255, 154, 46)
tmp = tempfile.mkdtemp()
js = """const {chromium}=require('playwright'),fs=require('fs'),path=require('path');(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:256,height:256}});
for(const f of process.argv.slice(1)){await p.setContent('<body style="margin:0;background:transparent"><style>svg{width:256px;height:256px;display:block}</style>'+fs.readFileSync(f,'utf8'));
await p.screenshot({path:process.env.OUT+'/'+path.basename(f,'.svg')+'.png',omitBackground:true});}await b.close()})()"""
svgs = sorted(glob.glob('tools/svg/*.svg'))
subprocess.run(['node', '-e', js, *[os.path.abspath(s) for s in svgs]], check=True, env={**os.environ, 'OUT': tmp})
for s in svgs:
    name = os.path.basename(s)[:-4]
    big = Image.open(f'{tmp}/{name}.png').convert('RGBA')
    out = Image.new('RGBA', (16, 16))
    for gy in range(16):
        for gx in range(16):
            cell = big.crop((gx * 16, gy * 16, gx * 16 + 16, gy * 16 + 16)).getdata()
            a = sum(p[3] for p in cell) / (255 * 256)                       # coverage of the dot
            if a < 0.35: continue
            r, g, b = (sum(p[i] * p[3] for p in cell) / max(1, sum(p[3] for p in cell)) for i in range(3))
            d = lambda c: (r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2
            out.putpixel((gx, gy), (*min((LIGHT, ORANGE), key=d), 255))
    out.resize((64, 64), Image.NEAREST).save(f'icons/ui/{name}.png')
    print(name)
