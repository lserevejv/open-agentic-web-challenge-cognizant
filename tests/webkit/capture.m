// SPDX-License-Identifier: Apache-2.0
// Run the unmodified dist bundles with two distinct HTTP origins without
// opening a socket. Only this test process uses the in-memory URL adapter.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static NSString *assetRoot;

@interface SiteFiles : NSURLProtocol
@end

@implementation SiteFiles
+ (BOOL)canInitWithRequest:(NSURLRequest *)request {
    return [@[@"http", @"https"] containsObject:request.URL.scheme];
}
+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request { return request; }
- (void)stopLoading {}
- (void)startLoading {
    NSURL *url = self.request.URL;
    NSString *site = nil;
    if ([url.host isEqual:@"127.0.0.1"] && url.port.intValue == 8080) site = @"kiln";
    if ([url.host isEqual:@"localhost"] && url.port.intValue == 8081) site = @"units";
    NSString *path = url.path.length > 1 ? url.path : @"index.html";
    NSData *data = nil;
    if (site && ![path.pathComponents containsObject:@".."]) {
        NSString *directory = [assetRoot stringByAppendingPathComponent:site];
        data = [NSData dataWithContentsOfFile:[directory stringByAppendingPathComponent:path]];
    }
    NSDictionary *types = @{@"js":@"text/javascript", @"html":@"text/html", @"css":@"text/css", @"json":@"application/json"};
    NSDictionary *headers = @{@"Content-Type":types[path.pathExtension] ?: @"text/plain", @"Access-Control-Allow-Origin":@"*"};
    NSHTTPURLResponse *response = [[NSHTTPURLResponse alloc] initWithURL:url statusCode:data ? 200 : 404 HTTPVersion:@"HTTP/1.1" headerFields:headers];
    [self.client URLProtocol:self didReceiveResponse:response cacheStoragePolicy:NSURLCacheStorageNotAllowed];
    if (data) [self.client URLProtocol:self didLoadData:data];
    [self.client URLProtocolDidFinishLoading:self];
}
@end

static void tick(void) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.025]];
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc != 5) return 2;
        NSString *scenario = @(argv[1]);
        [NSApplication sharedApplication];
        assetRoot = [NSFileManager.defaultManager.currentDirectoryPath stringByAppendingPathComponent:@"dist"];
        [NSURLCache setSharedURLCache:[[NSURLCache alloc] initWithMemoryCapacity:4000000 diskCapacity:0 diskPath:nil]];
        [NSURLProtocol registerClass:SiteFiles.class];
        WebPreferences *prefs = [[WebPreferences alloc] initWithIdentifier:@"KilnTest"];
        prefs.autosaves = NO;
        prefs.usesPageCache = NO;
        prefs.privateBrowsingEnabled = YES;
        prefs.javaScriptEnabled = YES;
        NSRect frame = NSMakeRect(0,0,atoi(argv[2]),atoi(argv[3]));
        WebView *view = [[WebView alloc] initWithFrame:frame frameName:nil groupName:nil];
        view.preferences = prefs;
        BOOL isUnits = [scenario isEqual:@"units"];
        NSString *url = isUnits ? @"http://localhost:8081/" : @"http://127.0.0.1:8080/";
        [view.mainFrame loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:url]]];
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:12];
        while (![[view stringByEvaluatingJavaScriptFromString:@"!!document.querySelector('.kiln-send')"] isEqual:@"true"] && deadline.timeIntervalSinceNow > 0) tick();
        NSString *driver = [NSString stringWithContentsOfFile:@"tests/webkit/drive.js" encoding:NSUTF8StringEncoding error:NULL];
        if (!driver || deadline.timeIntervalSinceNow <= 0) return 3;
        [view stringByEvaluatingJavaScriptFromString:driver];
        [view stringByEvaluatingJavaScriptFromString:[NSString stringWithFormat:@"checkPage('%@')", scenario]];
        NSString *status;
        do { tick(); status = [view stringByEvaluatingJavaScriptFromString:@"window.captureState || ''"]; }
        while (!status.length && deadline.timeIntervalSinceNow > 0);
        if (![status isEqual:@"ok"]) { NSLog(@"%@: %@", scenario, status.length ? status : @"timed out"); return 4; }
        for (int i=0;i<8;i++) tick();
        NSBitmapImageRep *rep = [view bitmapImageRepForCachingDisplayInRect:frame];
        [view cacheDisplayInRect:frame toBitmapImageRep:rep];
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (![png writeToFile:@(argv[4]) atomically:YES]) return 5;
        NSLog(@"PASS %@ — %@", scenario, @(argv[4]));
    }
    return 0;
}
