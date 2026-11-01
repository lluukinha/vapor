const { Arch } = require('builder-util');
const { prepareNativeInput } = require('./prepare-native-input');

module.exports = async context => {
  prepareNativeInput(context.electronPlatformName, Arch[context.arch]);
};
