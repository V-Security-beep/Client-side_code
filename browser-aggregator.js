// browser-aggregator.js - Pure client-side version for Mink extension
//We use a class-based approach. The aggregator maintains its own state and handles timeouts to prevent hanging requests.
class MinkAggregator {
  constructor() {
    this.TIMEOUT_MS = 10000;
    this.results = [];
  }

  // Browser-compatible fetch with timeout
  //This is the key difference from our original Node.js version.
  //  We use the browser's native fetch() API instead of Node.js libraries.
  //  The AbortController lets us cancel requests that take too long - essential when dealing with unreliable archive APIs.
  async fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.TIMEOUT_MS);
    
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MinkExtension/1.0)',
          'Accept': 'application/json, text/plain, */*',
          ...options.headers
        }
      });
      
      clearTimeout(timeout);
      return response;
    } catch (error) {
      clearTimeout(timeout);
      throw error;
    }
  }

  // Parse link format timemap
  //Different archives return data in different formats.
  //  Some return JSON, others return 'link format' (a text-based format).
  //  We parse both and convert everything to a standardized structure.
  parseLinkFormatTimemap(text, sourceName) {
    const mementos = [];
    const lines = text.split('\n');

    for (let line of lines) {
      line = line.trim();
      if (line.includes('rel="memento"')) {
        const uriMatch = line.match(/<([^>]+)>/);
        const datetimeMatch = line.match(/datetime="([^"]+)"/);
        if (uriMatch && datetimeMatch) {
          mementos.push({
            uri: uriMatch[1],
            datetime: datetimeMatch[1],
            source: sourceName
          });
        }
      }
    }
    return mementos;
  }

  // Fetch from Internet Archive CDX API
  //We query three different archive services because no single archive has complete coverage.
  //  Each service has different APIs and data formats, so we normalize everything into a consistent format.
  async fetchFromInternetArchive(url) {
    console.log('Fetching from Internet Archive...');
    const cdxUrl = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&output=json&limit=50&fl=timestamp,original,statuscode`;
    
    try {
      const response = await this.fetchWithTimeout(cdxUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      
      const data = await response.json();
      if (data.length <= 1) return [];
      
      // Skip header row and convert to memento format
      return data.slice(1)
        .filter(row => row[2] === '200') // Only successful captures
        .map(row => ({
          uri: `https://web.archive.org/web/${row[0]}/${row[1]}`,
          datetime: row[0],
          source: 'Internet Archive'
        }));
    } catch (error) {
      console.error('Internet Archive failed:', error.message);
      return [];
    }
  }

  // Fetch from Archive.today
  async fetchFromArchiveToday(url) {
    console.log('Fetching from Archive.today...');
    // Archive.today doesn't have a public API, but we can try their search
    const searchUrl = `https://archive.today/timemap/json/${encodeURIComponent(url)}`;
    
    try {
      const response = await this.fetchWithTimeout(searchUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      
      const text = await response.text();
      return this.parseLinkFormatTimemap(text, 'Archive.today');
    } catch (error) {
      console.error('Archive.today failed:', error.message);
      return [];
    }
  }

  // Fetch from Memento Hub (if available)
  async fetchFromMementoHub(url) {
    console.log('Fetching from Memento Hub...');
    const hubUrl = `http://swap.stanford.edu/timemap/json/${encodeURIComponent(url)}`;
    
    try {
      const response = await this.fetchWithTimeout(hubUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      
      const text = await response.text();
      
      // Try to parse as JSON first
      try {
        const data = JSON.parse(text);
        if (data.mementos && data.mementos.list) {
          return data.mementos.list.map(memento => ({
            uri: memento.uri,
            datetime: memento.datetime,
            source: 'Memento Hub'
          }));
        }
      } catch (jsonError) {
        // If JSON fails, try link format
        return this.parseLinkFormatTimemap(text, 'Memento Hub');
      }
      
      return [];
    } catch (error) {
      console.error('Memento Hub failed:', error.message);
      return [];
    }
  }

  // Main aggregation function
  //We use Promise.allSettled() to query all three archives simultaneously. 
  // This is faster than sequential requests and more robust - if one archive fails, the others continue working.
  async aggregateArchives(url, onProgress = null) {
    console.log(`Starting aggregation for: ${url}`);
    this.results = [];
    
    const sources = [
      { name: 'Internet Archive', fetch: () => this.fetchFromInternetArchive(url) },
      { name: 'Archive.today', fetch: () => this.fetchFromArchiveToday(url) },
      { name: 'Memento Hub', fetch: () => this.fetchFromMementoHub(url) }
    ];

    const results = await Promise.allSettled(
      sources.map(async (source) => {
        if (onProgress) onProgress(`Fetching from ${source.name}...`);
        const mementos = await source.fetch();
        if (onProgress) onProgress(`${source.name}: ${mementos.length} mementos`);
        return mementos;
      })
    );

    // Collect all successful results
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        this.results.push(...result.value);
      } else {
        console.error(`${sources[index].name} failed:`, result.reason);
      }
    });

    // Remove duplicates based on URI
    //Since multiple archives might have the same snapshots, we remove duplicates.
    // Then we sort chronologically so users see the most recent archives first.
    const uniqueResults = this.results.filter((memento, index, arr) => 
      arr.findIndex(m => m.uri === memento.uri) === index
    );

    // Sort by datetime (newest first)
    uniqueResults.sort((a, b) => new Date(b.datetime) - new Date(a.datetime));

    console.log(`Aggregation complete: ${uniqueResults.length} unique mementos`);
    return uniqueResults;
  }

  // Export results in various formats
  exportResults(format = 'json') {
    switch (format) {
      case 'json':
        return JSON.stringify(this.results, null, 2);
      case 'csv':
        const csv = ['URI,Datetime,Source'];
        this.results.forEach(m => {
          csv.push(`"${m.uri}","${m.datetime}","${m.source}"`);
        });
        return csv.join('\n');
      case 'urls':
        return this.results.map(m => m.uri).join('\n');
      default:
        return this.results;
    }
  }
}

// Usage example for Mink extension
async function runMinkAggregator(url) {
  const aggregator = new MinkAggregator();
  
  // Show progress in console (or send to extension popup)
  const onProgress = (message) => {
    console.log(`Progress: ${message}`);
    // For extension: chrome.runtime.sendMessage({type: 'progress', message});
  };

  try {
    const mementos = await aggregator.aggregateArchives(url, onProgress);
    
    console.log(`\n=== AGGREGATION RESULTS ===`);
    console.log(`Total mementos found: ${mementos.length}`);
    console.log(`\nSample results:`);
    console.table(mementos.slice(0, 5));
    
    return mementos;
  } catch (error) {
    console.error('Aggregation failed:', error);
    return [];
  }
}

// For direct browser usage or testing
if (typeof window !== 'undefined') {
  window.MinkAggregator = MinkAggregator;
  window.runMinkAggregator = runMinkAggregator;
}

// For extension or module usage
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { MinkAggregator, runMinkAggregator };
}