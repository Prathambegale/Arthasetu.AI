const axios = require('axios');
const cheerio = require('cheerio');

async function testDDG() {
  try {
    const url = 'https://lite.duckduckgo.com/lite/';
    const response = await axios.post(url, 'q=eggshell+waste+suppliers+bangalore', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });
    const $ = cheerio.load(response.data);
    const results = [];
    $('.result-snippet').each((i, el) => {
      if (i < 5) results.push($(el).text().trim());
    });
    console.log("DDG Results found:", results.length);
    console.log(results);
  } catch (e) {
    console.error(e.message);
  }
}
testDDG();
