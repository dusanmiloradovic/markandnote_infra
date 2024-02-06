function handler( event ) {
    var request = event.request;
    var uri = request.uri;

    // Check whether the URI starts with the app path and redirect to app.html

    if ( uri.startsWith("/app/")) {
        var rest=uri.substring(5);
        request.uri = `/app.html${rest}`
    }
    console.log(request);
    return request;
}
