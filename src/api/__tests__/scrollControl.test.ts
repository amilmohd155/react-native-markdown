import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';
import { ScrollController } from '../scrollControl';

const scroll = (y: number, content: number, viewport = 600) =>
  ({
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { width: 300, height: content },
      layoutMeasurement: { width: 300, height: viewport },
    },
  }) as NativeSyntheticEvent<NativeScrollEvent>;

const layout = (height: number) =>
  ({
    nativeEvent: { layout: { x: 0, y: 0, width: 300, height } },
  }) as LayoutChangeEvent;

it('follows a viewport shrink whose scroll event arrives before onLayout', () => {
  const scrollToEnd = jest.fn();
  const control = new ScrollController(false);
  control.configure(40, 3);
  control.setInstance({ scrollToEnd });
  control.onLayout(layout(600));
  control.onContentSizeChange(300, 9040);
  control.onScroll(scroll(8440, 9040));
  scrollToEnd.mockClear();
  // Web: the browser's scroll event already carries the new viewport.
  control.onScroll(scroll(8440, 9040, 300));
  control.onLayout(layout(300));
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});

it('keeps following when a re-estimated height shrinks and the offset moves up', () => {
  const scrollToEnd = jest.fn();
  const control = new ScrollController(true);
  control.configure(40, 3);
  control.setInstance({ scrollToEnd });
  control.onContentSizeChange(300, 1000);
  control.onScroll(scroll(400, 1000));
  // The size change arrives first, then the browser moves the offset up.
  control.onContentSizeChange(300, 960);
  control.onScroll(scroll(300, 960));
  scrollToEnd.mockClear();
  control.onContentSizeChange(300, 1100);
  expect(scrollToEnd).toHaveBeenCalledTimes(1);
});

describe('web End key', () => {
  const setup = () => {
    const scrollToEnd = jest.fn();
    const control = new ScrollController(false);
    control.configure(40, 3);
    control.setInstance({ scrollToEnd });
    control.onContentSizeChange(300, 1000);
    control.onScroll(scroll(400, 1000));
    // The user scrolls up: paused.
    control.onScroll(scroll(100, 1000));
    control.onContentSizeChange(300, 1100);
    scrollToEnd.mockClear();
    return { control, scrollToEnd };
  };

  it('resumes following although the jump landed short of the tail', () => {
    const { control, scrollToEnd } = setup();
    control.onEndKey({ key: 'End' });
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    // The browser's jump lands 200 px short of the grown content.
    control.onScroll(scroll(300, 1100));
    control.onScroll(scroll(300, 1100));
    control.onContentSizeChange(300, 1200);
    expect(scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('ignores other keys', () => {
    const { control, scrollToEnd } = setup();
    control.onEndKey({ key: 'PageDown' });
    control.onContentSizeChange(300, 1300);
    expect(scrollToEnd).not.toHaveBeenCalled();
  });
});

describe('already at the end', () => {
  const setup = () => {
    const scrollToEnd = jest.fn();
    const control = new ScrollController(false);
    control.configure(40, 3);
    control.setInstance({ scrollToEnd });
    // Float32 content height, offset snapped to a third of a pixel (iOS).
    control.onContentSizeChange(300, 35873.6640625);
    control.onScroll(scroll(35273 + 2 / 3, 35873.6640625));
    scrollToEnd.mockClear();
    return { control, scrollToEnd };
  };

  it('does not answer a momentum end with another scrollToEnd', () => {
    const { control, scrollToEnd } = setup();
    // iOS emits one for each non-animated `scrollToEnd` that is not a no-op.
    control.onMomentumScrollEnd(scroll(35273 + 2 / 3, 35873.6640625));
    expect(scrollToEnd).not.toHaveBeenCalled();
  });

  it('still catches up after a fling that ended short of the end', () => {
    const { control, scrollToEnd } = setup();
    control.onMomentumScrollBegin();
    control.onContentSizeChange(300, 36000);
    control.onMomentumScrollEnd(scroll(35273 + 2 / 3, 36000));
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
  });

  it('still scrolls when the viewport grows past the end', () => {
    const { control, scrollToEnd } = setup();
    control.onLayout({
      nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 700 } },
    } as LayoutChangeEvent);
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
  });
});
