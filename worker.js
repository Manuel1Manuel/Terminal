export default {
  async fetch() {
    return new Response("Diese Website ist vorübergehend deaktiviert.", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store"
      }
    });
  }
};
