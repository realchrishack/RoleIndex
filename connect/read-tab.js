// This runs in the extension's isolated world, in the top frame only.
(() => {
  const provider = location.hostname.split('.')[1];
  const pages = {
    indeed:/^\/(?:jobs|q-[^/]*-jobs\.html)\/?$/i,
    glassdoor:/^\/Job\//i,
    linkedin:/^\/jobs\/(?!view(?:\/|$)|collections\/recommended\/?$)/i
  };
  if (!Object.hasOwn(pages,provider) || !pages[provider].test(location.pathname)) return null;
  return {provider,rows:globalThis.RoleIndexReader.collect(document,provider)};
})()
