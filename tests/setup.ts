// Screens and sheets read safe-area insets; give tests a provider-free mock.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
