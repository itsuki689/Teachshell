// Observe only this application's window. No global event tap or permissions.
#define NAPI_VERSION 8
#include <node_api.h>
#import <AppKit/AppKit.h>
#include <memory>

struct Sample {
  double x, y, dx, dy, timestamp;
  unsigned long phase, momentum;
  bool eligible, inverted;
};
struct Monitor {
  __strong id token = nil;
  __weak NSView *view = nil;
  napi_threadsafe_function callback = nullptr;
};
static void Stop(Monitor *monitor) {
  if (monitor->token) [NSEvent removeMonitor:monitor->token];
  monitor->token = nil;
  monitor->view = nil;
  if (monitor->callback) napi_release_threadsafe_function(monitor->callback, napi_tsfn_abort);
  monitor->callback = nullptr;
}
static void Deliver(napi_env env, napi_value callback, void *, void *data) {
  std::unique_ptr<Sample> sample(static_cast<Sample *>(data));
  if (!env || !callback) return;
  napi_value value, global;
  napi_create_object(env, &value);
  auto number = [&](const char *key, double number) {
    napi_value field; napi_create_double(env, number, &field);
    napi_set_named_property(env, value, key, field);
  };
  auto boolean = [&](const char *key, bool flag) {
    napi_value field; napi_get_boolean(env, flag, &field);
    napi_set_named_property(env, value, key, field);
  };
  number("x", sample->x); number("y", sample->y);
  number("deltaX", sample->dx); number("deltaY", sample->dy);
  number("timestamp", sample->timestamp * 1000);
  number("phase", sample->phase); number("momentum", sample->momentum);
  boolean("eligible", sample->eligible); boolean("inverted", sample->inverted);
  napi_get_global(env, &global);
  napi_call_function(env, global, callback, 1, &value, nullptr);
}
static napi_value Start(napi_env env, napi_callback_info info) {
  size_t argc = 2; napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  void *bytes = nullptr; size_t size = 0; napi_valuetype type;
  bool buffer = false;
  if (argc != 2 || napi_is_buffer(env, args[0], &buffer) != napi_ok || !buffer ||
      napi_get_buffer_info(env, args[0], &bytes, &size) != napi_ok || size != sizeof(void *) ||
      napi_typeof(env, args[1], &type) != napi_ok || type != napi_function) {
    napi_throw_type_error(env, nullptr, "Expected a native window handle and callback"); return nullptr;
  }
  Monitor *monitor; napi_get_instance_data(env, reinterpret_cast<void **>(&monitor));
  Stop(monitor);
  NSView *view = (__bridge NSView *)(*static_cast<void **>(bytes));
  if (![view isKindOfClass:[NSView class]] || !view.window || ![NSThread isMainThread]) {
    napi_throw_error(env, nullptr, "Scroll contact monitor requires the main window thread"); return nullptr;
  }
  napi_value name; napi_create_string_utf8(env, "Teachshell scroll contact", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, args[1], nullptr, name, 0, 1, nullptr,
      nullptr, nullptr, Deliver, &monitor->callback) != napi_ok) {
    napi_throw_error(env, nullptr, "Cannot create scroll contact callback"); return nullptr;
  }
  napi_unref_threadsafe_function(env, monitor->callback);
  monitor->view = view;
  monitor->token = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
    handler:^NSEvent *(NSEvent *event) {
      NSView *target = monitor->view;
      if (!target || event.window != target.window || !target.window.isKeyWindow) return event;
      NSPoint point = [target convertPoint:event.locationInWindow fromView:nil];
      auto *sample = new Sample{
        point.x, target.isFlipped ? point.y : target.bounds.size.height - point.y,
        event.scrollingDeltaX, event.scrollingDeltaY, event.timestamp,
        event.phase, event.momentumPhase,
        static_cast<bool>(event.hasPreciseScrollingDeltas && NSEvent.pressedMouseButtons == 0 &&
          !(event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl |
            NSEventModifierFlagOption | NSEventModifierFlagShift))),
        static_cast<bool>(event.isDirectionInvertedFromDevice)};
      if (napi_call_threadsafe_function(monitor->callback, sample, napi_tsfn_nonblocking) != napi_ok)
        delete sample;
      return event;
    }];
  napi_value result; napi_get_undefined(env, &result); return result;
}
static napi_value End(napi_env env, napi_callback_info) {
  Monitor *monitor; napi_get_instance_data(env, reinterpret_cast<void **>(&monitor));
  Stop(monitor);
  napi_value result; napi_get_undefined(env, &result); return result;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_set_instance_data(env, new Monitor(), [](napi_env, void *data, void *) {
    auto *monitor = static_cast<Monitor *>(data); Stop(monitor); delete monitor;
  }, nullptr);
  napi_property_descriptor methods[] = {
    {"start", nullptr, Start, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"stop", nullptr, End, nullptr, nullptr, nullptr, napi_default, nullptr}};
  napi_define_properties(env, exports, 2, methods);
  return exports;
}
NAPI_MODULE(scroll_contact, Init)
