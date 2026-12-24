# pxdns portfolio

A static page with no build step. Serve the folder with any web server:

```sh
python3 -m http.server
```

| File | What it holds |
| --- | --- |
| `index.html` | All the words, links and styles |
| `scene.js` | Scrolling, the ink drawing, the lens and the motion blur |
| `objects.js` | The 3D objects, one function each |
| `img/` | Screenshots, and the pictures used on the objects |
| `vendor/` | three.js and Lenis, with their licences |

Each project is a `<section>` holding a `.page` whose `data-thing` names its object. To add one, write a function in
`objects.js`, list it in `things` and `looks` in `scene.js`, then add the section and a line in the Work list.

Every object is drawn twice: once as ink on paper, and once in coloured glass. A drop of glass shows the coloured one. With reduced
motion turned on, nothing moves or blurs. Without WebGL, the words and pictures are still there.
