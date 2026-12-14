"""Home-screen icons for the standalone Sales Panel (generic bar chart; iOS rounds the corners itself)."""
import math, cairocffi as cairo
def icon(n, path):
    s = cairo.ImageSurface(cairo.FORMAT_RGB24, n, n); c = cairo.Context(s); k = n / 512
    def rr(x, y, w, h, r):
        c.new_sub_path(); c.arc(x+w-r, y+r, r, -math.pi/2, 0); c.arc(x+w-r, y+h-r, r, 0, math.pi/2)
        c.arc(x+r, y+h-r, r, math.pi/2, math.pi); c.arc(x+r, y+r, r, math.pi, 1.5*math.pi); c.close_path()
    c.set_source_rgb(0.165, 0.18, 0.2); c.paint()
    c.set_source_rgb(1, 1, 1)
    for i, h in enumerate([120, 210, 165, 265]):
        rr((118+i*76)*k, (392-h)*k, 48*k, h*k, 10*k); c.fill()
    c.set_source_rgb(0.30, 0.56, 0.88); rr(118*k, 408*k, 276*k, 14*k, 7*k); c.fill()
    s.write_to_png(path)
for n, f in [(512, 'icon-512.png'), (192, 'icon-192.png'), (180, 'apple-touch-icon.png')]:
    icon(n, 'pwa/' + f)
