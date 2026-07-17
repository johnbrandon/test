# Personal site & blog

A deliberately simple, accessible, standards-compliant static site: black
system-font text on a light background, one readable column, and minimal CSS.
No build step, no dependencies — just HTML and one stylesheet.

## Files

```
index.html            Landing page (intro, writing list, projects)
posts/
  hello-world.html    Example post: photo + code snippet + YouTube embed
  images/             Put post images here
404.html              Shown for unknown URLs (works on GitHub Pages & Netlify)
style.css             The entire stylesheet
.nojekyll             Tells GitHub Pages to serve files as-is
```

## Editing

- **Add a post:** copy `posts/hello-world.html` to a new file, edit the
  content, then add a matching `<li>` to the "Writing" list in `index.html`
  (newest at the top).
- **Add an image:** drop it in `posts/images/`, reference it, and always give
  it descriptive `alt` text.
- **Embed a video:** copy the `<div class="video">` block and replace
  `VIDEO_ID`. The wrapper keeps it 16:9 and responsive on every screen.
- Replace "Your Name", the `example.com` links, and the email throughout.

## Previewing locally

Open `index.html` directly, or run a local server so root-relative links
(`/`, `/style.css`) resolve exactly as they will in production:

```
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Hosting and pointing your domain

Any static host works. Two common, free options:

### GitHub Pages (this repo)
Pages has to be switched on once by hand — GitHub doesn't let automation
enable it. It's a one-time toggle; after that every push redeploys the site.

1. Go to **Settings → Pages** for `johnbrandon/test`.
2. Under **Build and deployment → Source**, choose **Deploy from a branch**.
3. Set **Branch** to `claude/accessible-landing-blog-5f2hkf` and folder to
   **`/ (root)`**, then **Save**.
4. Wait ~1 minute. Your site goes live at:
   **https://johnbrandon.github.io/test/**
   (All internal links are relative, so they work at this `/test/` path and
   will keep working once you point a custom domain at the root.)

Editing files from the GitHub mobile app commits to the branch, which
triggers an automatic redeploy — no desktop needed.

#### Pointing your own domain
5. Once you have a domain, open **Settings → Pages → Custom domain**, enter it
   (e.g. `www.example.com`), and **Save**. GitHub writes a `CNAME` file for you.
6. At your domain registrar / DNS provider, add records:
   - A subdomain like `www` → a **CNAME** record pointing to
     `johnbrandon.github.io`.
   - A bare/apex domain like `example.com` → four **A** records pointing to
     GitHub's IPs: `185.199.108.153`, `185.199.109.153`,
     `185.199.110.153`, `185.199.111.153`.
7. Back in **Settings → Pages**, tick **Enforce HTTPS** once the certificate
   is issued (can take a few minutes to an hour).

### Netlify / Cloudflare Pages / Vercel
1. Connect the repo (no build command, publish directory = project root).
2. In the host's dashboard, add your custom domain and follow its DNS
   instructions (usually a CNAME to their provided hostname, or nameserver
   change for Cloudflare).

DNS changes can take up to 24–48 hours to propagate, though they're often
much faster.

## Accessibility notes

This site was built to be usable by everyone:

- Semantic landmarks (`header`, `nav`, `main`, `article`, `footer`) and a
  logical heading order.
- A "Skip to main content" link for keyboard users.
- Visible keyboard focus outlines.
- Text sizes in `rem`/`em`, so the browser's font-size setting is respected;
  line length capped for readability.
- High-contrast near-black text on white (well above WCAG AA).
- Responsive images and video that never overflow the page.
- `prefers-reduced-motion` is honoured.

Worth a quick check after you make changes: run the page through
[WAVE](https://wave.webaim.org/) or your browser's Lighthouse accessibility
audit, and validate the HTML at <https://validator.w3.org/>.
