#import <GamitolabContractsSpec/GamitolabContractsSpec.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>
#import <ReactCommon/RCTTurboModuleWithJSIBindings.h>
#import <UIKit/UIKit.h>

// React Native's own wait on main. The header is private to it, so an app that enforces its public C++ API, or a
// version without it, does without: then only what this library itself asks of main runs during a wait.
#if !defined(RN_STRICT_API) && __has_include(<ReactCommon/RuntimeExecutorSyncUIThreadUtils.h>)
#import <ReactCommon/RuntimeExecutorSyncUIThreadUtils.h>
#define CONTRACTS_COORDINATES 1
#endif

using namespace facebook;

typedef void (^Work)(void);

/// The Swift half (`ReactNativeHost`), found by name: the Swift module does not depend on React Native.
@protocol GamitolabContractsHost
+ (void)coordinateWithPark:(void (^)(void (^arm)(Work wake)))park askMain:(void (^)(Work work))askMain;
+ (void)announceOwnThread;
+ (NSNumber *)connected;
+ (void)ended:(NSNumber *)generation;
+ (void)track:(NSString *)surfaceId rootView:(UIView * (^)(void))rootView;
@end

/// Tells the contracts library which root views the user sees and when the React Native instance ends, and lets the two
/// wait for each other's threads.
@interface GamitolabContracts : NSObject <NativeGamitolabContractsSpec, RCTTurboModuleWithJSIBindings>
@end

@implementation GamitolabContracts {
  NSNumber *_generation;
}

RCT_EXPORT_MODULE(GamitolabContracts)

@synthesize viewRegistry_DEPRECATED = _viewRegistry_DEPRECATED;

- (Class<GamitolabContractsHost>)host {
  return NSClassFromString(@"GamitolabContractsReactNativeHost");
}

/// JavaScript asked for this module, which it does before it uses a contract.
- (void)installJSIBindingsWithRuntime:(jsi::Runtime &)runtime callInvoker:(const std::shared_ptr<react::CallInvoker> &)callInvoker {
  [self.host announceOwnThread];
#if CONTRACTS_COORDINATES
  jsi::Runtime *address = &runtime;
  [self.host
      coordinateWithPark:^(void (^arm)(Work)) {
        // React Native waits here until "the runtime is free", which is when the library says so. The work it then runs
        // is empty: the call itself ran on the JavaScript thread.
        react::executeSynchronouslyOnSameThread_CAN_DEADLOCK(
            [arm, address](std::function<void(jsi::Runtime &)> &&resume) {
              auto shared = std::make_shared<std::function<void(jsi::Runtime &)>>(std::move(resume));
              arm(^{
                (*shared)(*address);
              });
            },
            [](jsi::Runtime &) {});
      }
      askMain:^(Work work) {
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
          RCTUnsafeExecuteOnMainQueueSync(work);
        });
      }];
#endif
}

- (NSNumber *)connected {
  _generation = [self.host connected];
  return _generation;
}

- (void)track:(NSString *)surfaceId {
  __weak RCTViewRegistry *registry = _viewRegistry_DEPRECATED;
  NSNumber *tag = @(surfaceId.integerValue);
  [self.host track:surfaceId
          rootView:^UIView * {
            return [registry viewForReactTag:tag];
          }];
}

- (void)invalidate {
  if (_generation != nil) [self.host ended:_generation];
}

- (std::shared_ptr<react::TurboModule>)getTurboModule:(const react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<react::NativeGamitolabContractsSpecJSI>(params);
}

@end
