# Testing store

A tiny static site for testing Sleeknote popups and Pushpine (staging) push notifications.

- `/`: shop home with four products
- `/products/<id>.html`: product pages (send `product_viewed`; "Add to cart" sends `add_to_cart` + `cart_updated`)
- `/cart.html`: cart (quantity changes send `add_to_cart` / `remove_from_cart` + `cart_updated`; "Start checkout" sends `checkout_started`). `?cart=<id>&items=<productId>:<qty>,…` restores a cart; this is the `recoveryUrl` sent with cart events.
- `/thank-you.html`: order confirmation, sends `purchase`
- `/shop.html`: event simulator: opt-in/consent/debug controls, single events, flows, and the log of every `track()` call
- `/inbox.html`: pushes this browser received (read from the Pushpine worker's `pushpine-shown-v1` cache), each field marked actual / fallback / missing
- `/page-one.html`, `/page-two.html`: Sleeknote test pages

Shared code lives in `assets/site.js` (catalog, cart, tracking, inbox checks) and `assets/site.css`. Product images are in `img/`.

Deploy the repository as a static project on Vercel. No build command or output directory is needed.
