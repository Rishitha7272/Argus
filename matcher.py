import numpy as np
import config


class Matcher:
    def __init__(self):
        data = np.load(config.EMB_FILE, allow_pickle=False)
        self.reg_nos = data['reg_nos']
        self.vectors = data['vectors']   # N x 512, already normalised

    def match(self, emb):
        sims = self.vectors @ emb        # cosine similarity
        order = np.argsort(-sims)
        best = order[0]
        best_sim = float(sims[best])
        second = float(sims[order[1]]) if len(order) > 1 else -1.0
        if best_sim >= config.MATCH_THRESHOLD and (best_sim - second) >= config.MARGIN:
            return str(self.reg_nos[best]), best_sim
        return None, best_sim
