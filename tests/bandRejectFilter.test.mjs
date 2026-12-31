import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandRejectFilterChannels } from '../src/audio/audioProcessing.ts';

const sampleRate = 48000;

function tone(hertz, seconds = 0.6, amplitude = 0.5) {
    const channel = new Float32Array(Math.round(seconds * sampleRate));

    for (let index = 0; index < channel.length; index += 1) {
        channel[index] = amplitude * Math.sin((2 * Math.PI * hertz * index) / sampleRate);
    }

    return channel;
}

function interiorRms(channel, skipSeconds = 0.1) {
    const skip = Math.round(skipSeconds * sampleRate);
    let sum = 0;

    for (let index = skip; index < channel.length - skip; index += 1) {
        sum += channel[index] * channel[index];
    }

    return Math.sqrt(sum / (channel.length - 2 * skip));
}

test('full mute preserves a tone in a narrow keep band', () => {
    const input = tone(3000);
    const [output] = bandRejectFilterChannels(
        [input],
        sampleRate,
        [
            { lowHz: 40, highHz: 2900 },
            { lowHz: 3100, highHz: 23976 }
        ],
        1
    );

    // The two blocks flanking the 200 Hz keep band must not stack their
    // edge fades across it and attenuate the retained tone.
    assert.ok(interiorRms(output) / interiorRms(input) > 0.9);
});

test('full mute preserves a tone in a wide keep band', () => {
    const input = tone(3000);
    const [output] = bandRejectFilterChannels(
        [input],
        sampleRate,
        [
            { lowHz: 40, highHz: 2000 },
            { lowHz: 6000, highHz: 23976 }
        ],
        1
    );

    assert.ok(interiorRms(output) / interiorRms(input) > 0.99);
});

test('full mute still silences a tone outside the keep band', () => {
    const input = tone(3000);
    const [output] = bandRejectFilterChannels(
        [input],
        sampleRate,
        [
            { lowHz: 40, highHz: 4000 },
            { lowHz: 5000, highHz: 23976 }
        ],
        1
    );

    assert.ok(interiorRms(output) < 0.02 * interiorRms(input) + 1e-6);
});
