import { describe, expect, it } from 'vitest';
import { datasetSnippet, kernelConfigureCode, kernelImportCode, newNotebookPath, projectNotebookDir, pythonName } from './rules';

describe('projectNotebookDir', () => {
  it('gives each project its own folder', () => {
    expect(projectNotebookDir('penguins')).toBe('projects/penguins');
  });
});

describe('newNotebookPath', () => {
  it('adds the extension and puts it in the folder', () => {
    expect(newNotebookPath('projects/p', 'Churn model')).toEqual({ path: 'projects/p/Churn model.ipynb' });
    expect(newNotebookPath('projects/p', ' eda.ipynb ')).toEqual({ path: 'projects/p/eda.ipynb' });
  });
  it('refuses names that would leave the folder or are empty', () => {
    expect(newNotebookPath('projects/p', '')).toHaveProperty('error');
    expect(newNotebookPath('projects/p', '../x')).toHaveProperty('error');
    expect(newNotebookPath('projects/p', 'a/b')).toHaveProperty('error');
    expect(newNotebookPath('projects/p', '.hidden')).toHaveProperty('error');
  });
  it('refuses a name already taken', () => {
    expect(newNotebookPath('projects/p', 'eda', ['eda.ipynb'])).toHaveProperty('error');
    expect(newNotebookPath('projects/p', 'test', ['Test.ipynb'])).toEqual({ error: 'Test is already here (names ignore case). Open it, or pick another name.' });
  });
});

describe('pythonName', () => {
  it('turns a dataset name into a variable name', () => {
    expect(pythonName('penguins')).toBe('penguins');
    expect(pythonName('Fare training-2024')).toBe('fare_training_2024');
    expect(pythonName('2024 trips')).toBe('df_2024_trips');
    expect(pythonName('class')).toBe('class_df');
    expect(pythonName('***')).toBe('df');
  });
});

describe('datasetSnippet', () => {
  it('loads the dataset and shows its first rows', () => {
    expect(datasetSnippet('fare training')).toBe('fare_training = openscale.dataset("fare training")\nfare_training.head()');
  });
});

describe('kernel setup', () => {
  it('imports the helper on its own, so it exists even before a token arrives', () => {
    expect(kernelImportCode()).toBe('import openscale.notebook as openscale');
  });

  it('connects the kernel to the project, with values safely quoted', () => {
    expect(kernelConfigureCode('sales', 'osk_"x\\')).toBe('openscale.configure(project="sales", token="osk_\\"x\\\\")\nopenscale.remember()');
  });
});