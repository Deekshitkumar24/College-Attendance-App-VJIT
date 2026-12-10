import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

class AlphabeticalSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId));
  }
}

export default defineConfig({
  test: {
    include: ['test/**/*.int.spec.ts'],
    fileParallelism: false,
    sequence: {
      sequencer: AlphabeticalSequencer,
    },
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});

