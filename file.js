async function fetchMementosParallel(url) {  //it takes one input parameter, url, which is the webpage we want to look up in archives.
  const archives = [ //Here we make a list (archives) of APIs we want to query. We can easily add more archives later by adding more URLs to this array.
    `http://web.archive.org/web/timemap/json/${url}`,   // Internet Archive
    `https://arquivo.pt/wayback/timemap/json?url=${url}`
    // More archives can be added
  ];

  const requests = archives.map(api => //For every archive URL in the list, we create a fetch request.
    fetch(api) //tries to get data from the archive.
      .then(res => res.json()) //converts the response into JSON format.
      .catch(err => ({ error: err.message })) // if the archive doesn’t respond or there’s an error, instead of crashing, we just save an error object.
  );

  const results = await Promise.all(requests); //Promise.all() runs all fetch requests in parallel.
  return results; //It waits until all archives have either responded with JSON or returned an error.The final results are stored in the results array.
} //The function finally returns an array of results.Each element in the array corresponds to one archive (either JSON data or an error message).


// Example usage inside content.js
//This is how you would actually use the function inside content.js.
//window.location.href grabs the current page the user is visiting.
//We call fetchMementosParallel(testUrl) with that page’s URL.
//await makes sure we wait for all archives to respond.
//console.log just prints results for now — but in the real extension, instead of printing, we’d update Mink’s UI panel (the progress bar + results list you already built).
(async () => { 
  const testUrl = window.location.href;
  const mementos = await fetchMementosParallel(testUrl);

  console.log("Aggregated results:", mementos);

  
})();


//This code asks multiple archives for mementos at the same time, waits until all respond, 
// and then gives you all the results back. That’s why it’s a client-side aggregator — no server, no localhost,
//  everything happens directly inside the extension.