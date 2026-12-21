// RoleIndex public board reader for macOS 11+. One request per process.
// Reads one validated search URL on stdin. No account or shared browser state.
// Build with Cocoa and WebKit and place RoleIndexWeb next to connect/reader.js.
// stdout contains exactly {provider,rows,error}. Each row is public job metadata.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <unistd.h>
#include <signal.h>

static NSString *board;
static NSURL *target;

static BOOL allowed(NSURL *u, BOOL initial) {
    if (![u.scheme isEqual:@"https"] || u.user || u.password || u.port || (initial && u.fragment)) return NO;
    NSString *p = u.path ?: @"";
    if ([board isEqual:@"indeed"] && [u.host isEqual:@"www.indeed.com"]) {
        return [p isEqual:@"/jobs"] || (!initial && [p hasPrefix:@"/q-"] && [p hasSuffix:@"-jobs.html"]);
    }
    if ([board isEqual:@"glassdoor"] && [u.host isEqual:@"www.glassdoor.com"]) {
        return [p isEqual:@"/Job/jobs.htm"] || (!initial && [p hasPrefix:@"/Job/"] && [p hasSuffix:@".htm"]);
    }
    if ([board isEqual:@"linkedin"] && [u.host isEqual:@"www.linkedin.com"]) {
        return [p isEqual:@"/jobs/search"] || [p isEqual:@"/jobs/search/"] ||
               (!initial && [p hasPrefix:@"/jobs/"] && [p hasSuffix:@"-jobs"]);
    }
    return NO;
}
static BOOL setup(NSString *line) {
    NSURLComponents *c=[NSURLComponents componentsWithString:line];
    NSDictionary *providers=@{@"www.indeed.com":@"indeed", @"www.glassdoor.com":@"glassdoor", @"www.linkedin.com":@"linkedin"};
    board=providers[c.host ?: @""];
    target=c.URL;
    if (!board || !allowed(target, YES) || ![c.percentEncodedPath isEqual:c.path]) return NO;
    NSArray *keys=@{@"indeed":@[@"q",@"l"],@"glassdoor":@[@"sc.keyword",@"locKeyword"],@"linkedin":@[@"keywords",@"location"]}[board];
    if ([board isEqual:@"glassdoor"] && c.queryItems.count==3) {
        keys=@[@"sc.keyword",@"locT",@"locId"];
        NSString *kind=c.queryItems[1].value, *value=c.queryItems[2].value;
        if (!([kind isEqual:@"S"] || [kind isEqual:@"C"]) || !value.length || value.length>10 ||
            [value rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789"] invertedSet]].location!=NSNotFound) return NO;
    }
    if (c.queryItems.count!=keys.count) return NO;
    for (NSUInteger i=0; i<keys.count; ++i) {
        NSURLQueryItem *q=c.queryItems[i];
        if (![q.name isEqual:keys[i]] || !q.value || q.value.length>320 ||
           [q.value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location!=NSNotFound) return NO;
    }
    return YES;
}
static void output(NSArray *rows, NSString *reason) {
    NSData *json=[NSJSONSerialization dataWithJSONObject:@{@"provider":board ?: @"", @"rows":rows ?: @[], @"error":reason ?: @""} options:0 error:nil];
    if (json) fwrite(json.bytes, 1, json.length, stdout);
    putchar('\n');
    fflush(stdout);
}
// Some public boards keep an inactive sign-in form inside a hidden template.
// Do not read on a visible verification, password or access-denied screen.
static NSString *readerScript(NSString *js, NSString *provider) {
    return [NSString stringWithFormat:
        @"(() => {"
         "const gate=/verify (that )?you(’|'| a)?re (a )?human|just a moment|access denied|security check|additional verification required|unusual traffic|are you a robot|verify your identity|captcha/i;"
         "const prompted=[...document.querySelectorAll('input[type=password],#challenge-running,form#challenge-form,iframe[title*=challenge i]')]"
         ".some(n=>n.getClientRects().length && getComputedStyle(n).visibility!=='hidden');"
         "if(prompted||gate.test(document.title)||gate.test((document.body?.innerText||'').slice(0,550))) return {blocked:true};"
         "%@\n;return {rows:globalThis.RoleIndexReader.collect(document,'%@')};})()", js, provider];
}
// The only interactive element is the window close button. Searches never
// accept account details or act on any of the controls in the search page.
@interface ResultsView : WKWebView
@end
@implementation ResultsView
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)acceptsFirstResponder { return NO; }
@end
@interface BoardReader : NSObject<WKNavigationDelegate, NSWindowDelegate>
@property(strong) WKWebView *web;
@property(strong) NSPanel *panel;
@property(strong) NSString *script;
@property(strong) WKContentWorld *world;
@property BOOL finished;
@end
@implementation BoardReader
- (void)finish:(NSArray *)rows error:(NSString *)error {
    if (self.finished) return;
    self.finished=YES;
    self.web.navigationDelegate=nil;
    [self.web stopLoading];
    [self.panel orderOut:nil];
    output(rows,error);
    [NSApp stop:nil];
    [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:NO];
}
- (void)windowWillClose:(NSNotification *)note { [self finish:nil error:@"Closed"]; }
- (void)start {
    NSURL *dir=NSBundle.mainBundle.executableURL.URLByDeletingLastPathComponent;
    NSString *js=[NSString stringWithContentsOfURL:[dir URLByAppendingPathComponent:@"reader.js"] encoding:NSUTF8StringEncoding error:nil];
    if (!js.length) { [self finish:nil error:@"Reader unavailable"]; return; }
    self.world=[WKContentWorld worldWithName:@"RoleIndexPublicJobs"];
    self.script=readerScript(js, board);
    // The temporary WebKit store is discarded at process exit. Never use a
    // user's browser profile, credentials, shared storage, or custom user agent.
    WKWebViewConfiguration *cfg=[WKWebViewConfiguration new];
    cfg.websiteDataStore=WKWebsiteDataStore.nonPersistentDataStore;
    cfg.preferences.javaScriptCanOpenWindowsAutomatically=NO;
    cfg.mediaTypesRequiringUserActionForPlayback=WKAudiovisualMediaTypeAll;
    self.web=[[ResultsView alloc] initWithFrame:NSMakeRect(0,0,920,590) configuration:cfg];
    self.web.navigationDelegate=self;
    self.panel=[[NSPanel alloc] initWithContentRect:self.web.frame styleMask:(NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskNonactivatingPanel) backing:NSBackingStoreBuffered defer:NO];
    self.panel.title=[NSString stringWithFormat:@"RoleIndex · Checking %@",target.host];
    self.panel.delegate=self;
    self.panel.floatingPanel=NO;
    self.panel.hidesOnDeactivate=NO;
    self.panel.contentView=self.web;
    [self.panel center];
    NSRect screen=NSScreen.mainScreen.visibleFrame, frame=self.panel.frame;
    CGFloat page=[board isEqual:@"glassdoor"] ? 1 : [board isEqual:@"indeed"] ? 0 : 0.5;
    frame.size.width=MIN(frame.size.width,screen.size.width);
    frame.size.height=MIN(frame.size.height,screen.size.height);
    frame.origin.x=screen.origin.x+page*(screen.size.width-frame.size.width);
    [self.panel setFrame:NSIntersectionRect(frame,screen) display:NO];
    [self.panel orderFront:nil];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 13*NSEC_PER_SEC),dispatch_get_main_queue(),^{[self finish:nil error:@"Timeout"];});
    [self.web loadRequest:[NSURLRequest requestWithURL:target cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:12]];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))reply {
    BOOL permitted=a.targetFrame.isMainFrame && allowed(a.request.URL,NO) && [a.request.HTTPMethod isEqual:@"GET"];
    reply(permitted ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
    if (!permitted && a.targetFrame.isMainFrame) [self finish:nil error:@"Board redirected outside public search"];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationResponse:(WKNavigationResponse *)r decisionHandler:(void (^)(WKNavigationResponsePolicy))reply {
    NSHTTPURLResponse *res=(NSHTTPURLResponse *)r.response;
    BOOL permitted=[res isKindOfClass:NSHTTPURLResponse.class] && res.statusCode==200 && allowed(res.URL,NO) && [res.MIMEType isEqual:@"text/html"];
    reply(permitted ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
    if (!permitted && r.isForMainFrame) [self finish:nil error:[res isKindOfClass:NSHTTPURLResponse.class] ? [NSString stringWithFormat:@"HTTP %ld", (long)res.statusCode] : @"No public response"];
}
- (void)webView:(WKWebView *)web didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)challenge completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *))reply {
    if ([challenge.protectionSpace.authenticationMethod isEqual:NSURLAuthenticationMethodServerTrust]) reply(NSURLSessionAuthChallengePerformDefaultHandling,nil);
    else reply(NSURLSessionAuthChallengeCancelAuthenticationChallenge,nil);
}
- (void)webView:(WKWebView *)web didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)error { [self finish:nil error:@"Search unavailable"]; }
- (void)webView:(WKWebView *)web didFailNavigation:(WKNavigation *)n withError:(NSError *)error { [self finish:nil error:@"Load failed"]; }
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web { [self finish:nil error:@"Web content unavailable"]; }
- (void)read:(unsigned)count {
    if(self.finished || !allowed(self.web.URL, NO)) { [self finish:nil error:@"Outside search"]; return; }
    [self.web evaluateJavaScript:self.script inFrame:nil inContentWorld:self.world completionHandler:^(id data,NSError *err){
        if(self.finished) return;
        if(err || ![data isKindOfClass:NSDictionary.class] || !allowed(self.web.URL,NO)){ [self finish:nil error:@"Reader failed"]; return; }
        if([data[@"blocked"] boolValue]){ [self finish:nil error:@"Verification required"]; return; }
        NSArray *rows=data[@"rows"];
        if([rows isKindOfClass:NSArray.class] && rows.count){ [self finish:rows error:nil]; return; }
        if(count>=3){ [self finish:nil error:@"No readable jobs"]; return; }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC),dispatch_get_main_queue(),^{ [self read:count+1]; });
    }];
}
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)n { [self read:0]; }
@end
int main(void) {
    @autoreleasepool {
        alarm(15);
        char line[4097];
        if (!fgets(line,sizeof(line),stdin) || strlen(line)>=4096 || !setup([[NSString stringWithUTF8String:line] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet])) {
            output(nil,@"Invalid request");return 1;
        }
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        BoardReader *reader=[BoardReader new];
        dispatch_async(dispatch_get_main_queue(), ^{ [reader start]; });
        [NSApp run];
    }
    return 0;
}
