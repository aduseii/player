# The Crave logo and every icon made from it. python3 icons.py <player repo> <crave-live-tv repo> <out dir>
import sys,io,os,base64
from playwright.sync_api import sync_playwright
from PIL import Image
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from mk import ring,tri
OR='#ff8a00'
C=ring(134,112,64,40,30);P=tri(135,76,4)
Cs=ring(134,114,64,40,30);Ps=tri(137,82,4)      # under 32 px: heavier C, bigger play button
mark=lambda small=0,c=OR,p=OR:f'<path fill="{c}" d="{Cs if small else C}"/><path fill="{p}" d="{Ps if small else P}"/>'
def icon(s,shape='round',k=.72,small=0):
    r=dict(round=56,full=0)[shape]
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{s}" height="{s}" viewBox="0 0 256 256"><rect width="256" height="256" rx="{r}" fill="#000"/><g transform="translate(128 128) scale({k}) translate(-128 -128)">{mark(small)}</g></svg>'
if __name__=='__main__':
    PL,TV,OUT=sys.argv[1:4]
    raw=lambda b,t:f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><title>{t}</title>{b}</svg>'
    os.makedirs(OUT,exist_ok=True)
    for n,b in {'crave-logo-orange':mark(),'crave-logo-one-colour-white':mark(c='#fff',p='#fff'),'crave-logo-one-colour-black':mark(c='#000',p='#000')}.items(): open(f'{OUT}/{n}.svg','w').write(raw(b,'Crave'))
    open(f'{OUT}/crave-icon.svg','w').write(icon(256))
    font=base64.b64encode(open(f'{PL}/node_modules/@fontsource-variable/mona-sans/files/mona-sans-latin-standard-normal.woff2','rb').read()).decode()
    with sync_playwright() as p:
        b=p.chromium.launch();g=b.new_page()
        def png(html,w,h):
            g.set_viewport_size({'width':w,'height':h}); g.set_content(f'<style>@font-face{{font-family:M;src:url(data:font/woff2;base64,{font});font-weight:200 900;font-stretch:75% 125%}}*{{margin:0}}svg{{display:block}}</style>{html}'); g.evaluate('document.fonts.ready'); return Image.open(io.BytesIO(g.screenshot(omit_background=True)))
        png(icon(1024),1024,1024).save(f'{PL}/build/icon.png')
        sizes=[16,20,24,32,40,48,64,128,256]; ims=[png(icon(s,k=.86 if s<32 else .78 if s<64 else .72,small=s<32),s,s).convert('RGBA') for s in sizes]
        ims[-1].save(f'{PL}/build/icon.ico',sizes=[(s,s) for s in sizes],append_images=ims[:-1])
        png(icon(512,'full',.62),512,512).convert('RGB').save(f'{TV}/web/src/icon.png')
        res=f'{TV}/player/android/app/src/main/res'
        png(icon(192),192,192).save(f'{res}/mipmap-xhdpi/icon.png')
        ban=f'<div style="width:640px;height:360px;background:#000;display:flex;align-items:center;justify-content:center;gap:30px;color:#fff"><svg width="150" height="150" viewBox="14 10 224 236">{mark()}</svg><span style="font:800 112px/1 M;font-stretch:115%;letter-spacing:-.055em;padding-bottom:14px">crave</span></div>'
        png(ban,640,360).convert('RGB').save(f'{res}/drawable-xhdpi/banner.png')
        b.close()
