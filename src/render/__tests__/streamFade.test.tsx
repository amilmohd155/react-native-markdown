/** `FadeIn` honours Reduce Motion: no animation, fully opaque at once. */
import { AccessibilityInfo, Animated, StyleSheet, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { FadeIn } from '../fade';

const mount = () =>
  render(
    <FadeIn duration={200}>
      <Text testID="c">x</Text>
    </FadeIn>
  );
const opacityOf = () =>
  StyleSheet.flatten(screen.getByTestId('c').parent?.props.style).opacity;

describe('FadeIn reduce motion', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does not animate and shows content opaque with reduce motion on', async () => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);
    const timing = jest.spyOn(Animated, 'timing');
    await mount();
    await act(async () => {});
    expect(timing).not.toHaveBeenCalled();
    expect(opacityOf()).toBe(1);
  });

  it('animates with reduce motion off', async () => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);
    const timing = jest.spyOn(Animated, 'timing');
    await mount();
    await act(async () => {});
    expect(timing).toHaveBeenCalledTimes(1);
  });
});
