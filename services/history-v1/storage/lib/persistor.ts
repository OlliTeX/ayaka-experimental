import _ from 'lodash'
import Settings from '@overleaf/settings'
import metrics from '@overleaf/metrics'
import objectPersistor from '@overleaf/object-persistor'

const persistorConfig = _.cloneDeep(Settings.persistor)

persistorConfig.Metrics = metrics

export default objectPersistor(persistorConfig)
