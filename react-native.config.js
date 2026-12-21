module.exports = {
  dependency: {
    platforms: {
      ios: {},
      android: {
        sourceDir: './android/react-native',
        packageImportPath: 'import com.gamitolab.contracts.reactnative.ContractsPackage;',
        packageInstance: 'new ContractsPackage()',
      },
    },
  },
}
