const googleIt = require('google-it');

async function test() {
  try {
    const results = await googleIt({ query: 'eggshell waste wholesale suppliers in bangalore price' });
    console.log("Success! Found", results.length, "results.");
    console.log(results.slice(0, 3));
  } catch(e) {
    console.error("Error:", e);
  }
}
test();
