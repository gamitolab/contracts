#import <GamitolabContractsSpec/GamitolabContractsSpec.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTViewRegistry.h>
#import <UIKit/UIKit.h>

/// The Swift half (`ReactNativeHost`), found by name: the Swift module does not depend on React Native.
@protocol GamitolabContractsHost
+ (NSNumber *)connected;
+ (void)ended:(NSNumber *)generation;
+ (void)track:(NSString *)surfaceId rootView:(UIView * (^)(void))rootView;
@end

/// Tells the contracts library which root views the user sees and when the React Native instance ends.
@interface GamitolabContracts : NSObject <NativeGamitolabContractsSpec>
@end

@implementation GamitolabContracts {
  NSNumber *_generation;
}

RCT_EXPORT_MODULE(GamitolabContracts)

@synthesize viewRegistry_DEPRECATED = _viewRegistry_DEPRECATED;

- (Class<GamitolabContractsHost>)host {
  return NSClassFromString(@"GamitolabContractsReactNativeHost");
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

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeGamitolabContractsSpecJSI>(params);
}

@end
