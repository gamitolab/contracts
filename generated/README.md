# generated

Empty on purpose. `contracts generate` writes an app's contract code here (`specs`, `swift`, `kotlin`, and
`js` when asked), and `nitro-ui prepare` runs nitrogen on it into `../nitrogen/generated`. The package ships no
contract code of its own: `specs/Contracts.nitro.ts` is the registry for no contract, which `nitro-ui prepare`
accepts, and until the command has run the Swift build and the Gradle build of the package stop with a message that
names it. See the package README, "Generating".
